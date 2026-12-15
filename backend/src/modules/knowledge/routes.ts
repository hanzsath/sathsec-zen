import express, { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { HttpError } from '../../middleware/errors.js';
import { validateBody } from '../../middleware/validate.js';
import { validateCsrf, validateOrigin } from '../auth/middleware.js';
import { createPortableZip, MAX_EXPANDED_BYTES, readVaultZip } from './archive.js';
import {
  articleCreateSchema, articleListSchema, articleStateSchema, articleUpdateSchema, categoryCreateSchema, categoryUpdateSchema,
  exportSchema, favoriteSchema, importCommitSchema, importPreviewSchema, resolveLinkSchema, tagCreateSchema,
} from './schemas.js';
import {
  commitImport, createArticle, createCategory, createTag, exportArticles, getArticle, getAttachment, listArticleLinks,
  listArticles, listCategories, listRevisions, listTags, previewImport, resolveArticleLink, restoreRevision, setArticleArchived,
  setCategoryArchived, updateArticle, updateCategory, uploadAttachment,
} from './service.js';
import { env } from '../../config/env.js';
import { portablePath } from './archive.js';
import { detectImageType } from './storage.js';
import { replaceMarkdownImageReference } from './markdown.js';

export const knowledgeRouter = Router();
const asyncRoute = (handler: RequestHandler): RequestHandler => (request, response, next) => { Promise.resolve(handler(request, response, next)).catch(next); };
const unsafe = [validateOrigin, validateCsrf];
const uuid = z.uuid();
knowledgeRouter.use((_request, response, next) => { response.set('Cache-Control', 'no-store, private'); response.set('Pragma', 'no-cache'); next(); });
function id(value: string | string[] | undefined) {
  const parsed = uuid.safeParse(value);
  if (!parsed.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Knowledge identifier is invalid.');
  return parsed.data;
}
function parseQuery<T extends z.ZodType>(schema: T, value: unknown, message: string): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new HttpError(422, 'VALIDATION_ERROR', message);
  return parsed.data;
}
function parseCustomJson(request: { body: unknown }) {
  if (!Buffer.isBuffer(request.body)) throw new HttpError(415, 'KNOWLEDGE_IMPORT_CONTENT_TYPE', 'Use the Knowledge import content type.');
  try { return JSON.parse(request.body.toString('utf8')) as unknown; }
  catch { throw new HttpError(422, 'KNOWLEDGE_IMPORT_JSON', 'Import payload is not valid JSON.'); }
}
const importParser = express.raw({ type: 'application/vnd.sathsec-zen.knowledge-import+json', limit: '30mb' });
const zipParser = express.raw({ type: 'application/zip', limit: '30mb' });
const imageParser = express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: env.KNOWLEDGE_MAX_UPLOAD_BYTES });

knowledgeRouter.get('/articles', asyncRoute(async (req, res) => res.json(await listArticles(req.auth!.accountId, parseQuery(articleListSchema, req.query, 'Article filters are invalid.')))));
knowledgeRouter.post('/articles', ...unsafe, validateBody(articleCreateSchema), asyncRoute(async (req, res) => res.status(201).json({ article: await createArticle(req.auth!.accountId, req.body) })));
knowledgeRouter.get('/articles/:id', asyncRoute(async (req, res) => res.json({ article: await getArticle(req.auth!.accountId, id(req.params.id)) })));
knowledgeRouter.patch('/articles/:id', ...unsafe, validateBody(articleUpdateSchema), asyncRoute(async (req, res) => res.json({ article: await updateArticle(req.auth!.accountId, id(req.params.id), req.body) })));
knowledgeRouter.post('/articles/:id/archive', ...unsafe, validateBody(articleStateSchema), asyncRoute(async (req, res) => res.json({ article: await setArticleArchived(req.auth!.accountId, id(req.params.id), req.body.expectedUpdatedAt, true) })));
knowledgeRouter.post('/articles/:id/restore', ...unsafe, validateBody(articleStateSchema), asyncRoute(async (req, res) => res.json({ article: await setArticleArchived(req.auth!.accountId, id(req.params.id), req.body.expectedUpdatedAt, false) })));
knowledgeRouter.post('/articles/:id/favorite', ...unsafe, validateBody(favoriteSchema), asyncRoute(async (req, res) => res.json({ article: await updateArticle(req.auth!.accountId, id(req.params.id), { expectedUpdatedAt: req.body.expectedUpdatedAt, isFavorite: req.body.isFavorite }) })));
knowledgeRouter.get('/articles/:id/revisions', asyncRoute(async (req, res) => res.json({ revisions: await listRevisions(req.auth!.accountId, id(req.params.id)) })));
knowledgeRouter.post('/articles/:id/revisions/:revisionId/restore', ...unsafe, validateBody(articleStateSchema), asyncRoute(async (req, res) => res.json({ article: await restoreRevision(req.auth!.accountId, id(req.params.id), id(req.params.revisionId), req.body.expectedUpdatedAt) })));
knowledgeRouter.get('/articles/:id/links', asyncRoute(async (req, res) => res.json(await listArticleLinks(req.auth!.accountId, id(req.params.id)))));
knowledgeRouter.post('/articles/:id/links/:linkId/resolve', ...unsafe, validateBody(resolveLinkSchema), asyncRoute(async (req, res) => res.json({ link: await resolveArticleLink(req.auth!.accountId, id(req.params.id), id(req.params.linkId), req.body.targetArticleId, req.body.expectedUpdatedAt) })));

knowledgeRouter.get('/categories', asyncRoute(async (req, res) => res.json({ categories: await listCategories(req.auth!.accountId) })));
knowledgeRouter.post('/categories', ...unsafe, validateBody(categoryCreateSchema), asyncRoute(async (req, res) => res.status(201).json({ category: await createCategory(req.auth!.accountId, req.body) })));
knowledgeRouter.patch('/categories/:id', ...unsafe, validateBody(categoryUpdateSchema), asyncRoute(async (req, res) => res.json({ category: await updateCategory(req.auth!.accountId, id(req.params.id), req.body) })));
knowledgeRouter.post('/categories/:id/archive', ...unsafe, validateBody(articleStateSchema), asyncRoute(async (req, res) => res.json({ category: await setCategoryArchived(req.auth!.accountId, id(req.params.id), req.body.expectedUpdatedAt, true) })));
knowledgeRouter.post('/categories/:id/restore', ...unsafe, validateBody(articleStateSchema), asyncRoute(async (req, res) => res.json({ category: await setCategoryArchived(req.auth!.accountId, id(req.params.id), req.body.expectedUpdatedAt, false) })));
knowledgeRouter.get('/tags', asyncRoute(async (req, res) => res.json({ tags: await listTags(req.auth!.accountId) })));
knowledgeRouter.post('/tags', ...unsafe, validateBody(tagCreateSchema), asyncRoute(async (req, res) => res.status(201).json({ tag: await createTag(req.auth!.accountId, req.body.name) })));

knowledgeRouter.post('/import/preview', ...unsafe, importParser, asyncRoute(async (req, res) => {
  const parsed = importPreviewSchema.safeParse(parseCustomJson(req));
  if (!parsed.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Import preview is invalid.');
  res.json(await previewImport(req.auth!.accountId, parsed.data.files, parsed.data.images));
}));
knowledgeRouter.post('/import/zip/preview', ...unsafe, zipParser, asyncRoute(async (req, res) => {
  if (!Buffer.isBuffer(req.body)) throw new HttpError(415, 'KNOWLEDGE_IMPORT_CONTENT_TYPE', 'Upload a ZIP archive.');
  const vault = readVaultZip(req.body);
  const supportedImages = vault.images.flatMap((image) => { const mediaType = detectImageType(image.bytes); return mediaType ? [{ path: image.path, base64: Buffer.from(image.bytes).toString('base64'), mediaType }] : []; });
  const plan = await previewImport(req.auth!.accountId, vault.articles, supportedImages);
  res.json({ ...plan, unsupported: plan.unsupported + vault.unsupported + vault.images.length - supportedImages.length });
}));
knowledgeRouter.post('/import/commit', ...unsafe, importParser, asyncRoute(async (req, res) => {
  const parsed = importCommitSchema.safeParse(parseCustomJson(req));
  if (!parsed.success) throw new HttpError(422, 'VALIDATION_ERROR', 'Import confirmation is invalid.');
  res.status(201).json(await commitImport(req.auth!.accountId, parsed.data.files, parsed.data.images, parsed.data.expectedPlanHash));
}));
knowledgeRouter.post('/import/zip/commit', ...unsafe, zipParser, asyncRoute(async (req, res) => {
  if (!Buffer.isBuffer(req.body)) throw new HttpError(415, 'KNOWLEDGE_IMPORT_CONTENT_TYPE', 'Upload a ZIP archive.');
  const expectedPlanHash = req.get('X-Knowledge-Import-Plan');
  if (!expectedPlanHash || !/^[a-f0-9]{64}$/.test(expectedPlanHash)) throw new HttpError(422, 'VALIDATION_ERROR', 'A valid import preview token is required.');
  const vault = readVaultZip(req.body);
  const images = vault.images.flatMap((image) => { const mediaType = detectImageType(image.bytes); return mediaType ? [{ path: image.path, base64: Buffer.from(image.bytes).toString('base64'), mediaType }] : []; });
  const result = await commitImport(req.auth!.accountId, vault.articles, images, expectedPlanHash);
  res.status(201).json({ ...result, unsupported: vault.unsupported + vault.images.length - images.length });
}));
knowledgeRouter.post('/export', ...unsafe, validateBody(exportSchema), asyncRoute(async (req, res) => {
  const accountId = req.auth!.accountId;
  const [articles, categoryRows] = await Promise.all([exportArticles(accountId, req.body), listCategories(accountId, 501)]);
  if (categoryRows.length > 500) throw new HttpError(413, 'KNOWLEDGE_EXPORT_CATEGORY_COUNT', 'The selected export has too many categories to package safely.');
  const fileCount = articles.length + articles.reduce((sum, article) => sum + article.attachments.length, 0);
  if (fileCount > 500) throw new HttpError(413, 'KNOWLEDGE_EXPORT_FILE_COUNT', 'The selected export exceeds the 500-file limit.');
  const expandedBytes = articles.reduce((sum, article) => sum + Buffer.byteLength(article.title + article.markdownBody, 'utf8') + article.attachments.reduce((attachmentSum, attachment) => attachmentSum + attachment.byteSize, 0), 0);
  if (expandedBytes > MAX_EXPANDED_BYTES) throw new HttpError(413, 'KNOWLEDGE_EXPORT_SIZE', 'The selected export exceeds the 20 MB expanded-size limit.');
  const categoryMap = new Map(categoryRows.map((category) => [category.id, category]));
  const archive: Record<string, Uint8Array | string> = {};
  const used = new Set<string>();
  let packagedBytes = 0;
  const addFile = (filePath: string, contents: Uint8Array | string) => {
    packagedBytes += typeof contents === 'string' ? Buffer.byteLength(contents, 'utf8') : contents.byteLength;
    if (packagedBytes > MAX_EXPANDED_BYTES) throw new HttpError(413, 'KNOWLEDGE_EXPORT_SIZE', 'The selected export exceeds the 20 MB expanded-size limit.');
    archive[filePath] = contents;
  };
  for (const article of articles) {
    const categoryParts: string[] = [];
    let categoryId: string | null = article.categoryId;
    let depth = 0;
    while (categoryId && depth++ < 8) { const category = categoryMap.get(categoryId); if (!category) break; categoryParts.unshift(portablePath(category.name)); categoryId = category.parentId; }
    let path = article.sourcePath ?? `${categoryParts.length ? `${categoryParts.join('/')}/` : ''}${portablePath(article.title)}.md`;
    if (!/\.md$/i.test(path)) path += '.md';
    const base = path; let suffix = 2;
    while (used.has(path.toLowerCase())) path = base.replace(/\.md$/i, `-${suffix++}.md`);
    used.add(path.toLowerCase());
    let markdown = article.markdownBody;
    for (const attachment of article.attachments) {
      const name = portablePath(attachment.originalName);
      const extension = attachment.mediaType === 'image/jpeg' ? '.jpg' : attachment.mediaType === 'image/png' ? '.png' : '.webp';
      const imageName = /\.(?:png|jpe?g|webp)$/i.test(name) ? name : `${name}${extension}`;
      const imagePath = `attachments/${imageName}`;
      const stored = await getAttachment(accountId, attachment.id);
      let archiveImagePath = imagePath; const imageBase = imagePath.replace(/\.(?:png|jpe?g|webp)$/i, ''); const imageExt = imagePath.match(/\.(?:png|jpe?g|webp)$/i)?.[0] ?? '';
      let imageSuffix = 2; while (Object.hasOwn(archive, archiveImagePath)) archiveImagePath = `${imageBase}-${imageSuffix++}${imageExt}`;
      markdown = replaceMarkdownImageReference(markdown, `/api/v1/knowledge/attachments/${attachment.id}`, archiveImagePath, attachment.originalName);
      addFile(archiveImagePath, stored.bytes);
    }
    const frontmatter = `---\ntitle: ${JSON.stringify(article.title)}\ntags: [${article.tags.map(({ tag }) => JSON.stringify(tag.name)).join(', ')}]\n---\n\n`;
    addFile(path, frontmatter + markdown);
  }
  const zip = createPortableZip(archive);
  res.type('application/zip').set('Content-Disposition', 'attachment; filename=knowledge-export.zip').send(Buffer.from(zip));
}));
knowledgeRouter.post('/articles/:id/attachments', ...unsafe, imageParser, asyncRoute(async (req, res) => {
  if (!Buffer.isBuffer(req.body)) throw new HttpError(415, 'KNOWLEDGE_IMAGE_TYPE', 'Upload a JPEG, PNG or WebP image.');
  const expectedUpdatedAt = req.get('X-Knowledge-Updated-At');
  if (!expectedUpdatedAt || !z.iso.datetime({ offset: true }).safeParse(expectedUpdatedAt).success) throw new HttpError(422, 'VALIDATION_ERROR', 'A current article update token is required.');
  let originalName = req.get('X-File-Name') ?? 'image';
  try { originalName = decodeURIComponent(originalName); } catch { throw new HttpError(422, 'VALIDATION_ERROR', 'The image filename is invalid.'); }
  const row = await uploadAttachment(req.auth!.accountId, id(req.params.id), expectedUpdatedAt, req.body, req.get('Content-Type') ?? '', originalName);
  res.status(201).json({ attachment: { id: row.id, originalName: row.originalName, mediaType: row.mediaType, byteSize: row.byteSize, url: `/api/v1/knowledge/attachments/${row.id}` } });
}));
knowledgeRouter.get('/attachments/:id', asyncRoute(async (req, res) => {
  const attachment = await getAttachment(req.auth!.accountId, id(req.params.id));
  res.set('Content-Type', attachment.mediaType).set('X-Content-Type-Options', 'nosniff').set('Content-Length', String(attachment.bytes.byteLength)).set('Cache-Control', 'private, no-store').send(attachment.bytes);
}));
