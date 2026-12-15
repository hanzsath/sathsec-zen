import { createHash, randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { HttpError } from '../../middleware/errors.js';
import { MAX_ARCHIVE_FILES, MAX_EXPANDED_BYTES } from './archive.js';
import { articleTitleFromPath, extractFrontmatterTags, extractImageReferences, extractRelativeMarkdownLinks, extractWikiLinks, normalizeImportPath, replaceMarkdownImageReference, resolveVaultArticlePath, resolveVaultImagePath } from './markdown.js';
import { env } from '../../config/env.js';
import { detectImageType, removeStoredImage, writeImage } from './storage.js';

type Tx = Prisma.TransactionClient;
const MAX_LINKS_PER_ARTICLE = 500;
const MAX_IMPORT_LINKS = 10_000;
const conflict = () => new HttpError(409, 'KNOWLEDGE_CONFLICT', 'This knowledge item changed. Reload it and retry.');
const missing = () => new HttpError(404, 'KNOWLEDGE_NOT_FOUND', 'The requested knowledge item was not found.');
const normalized = (value: string) => value.normalize('NFC').trim().toLowerCase();
const textChanged = (a: { title: string; summary: string | null; markdownBody: string; categoryId: string | null }, b: { title?: string; summary?: string | null; markdownBody?: string; categoryId?: string | null }) =>
  (b.title !== undefined && b.title !== a.title) || (b.summary !== undefined && b.summary !== a.summary) || (b.markdownBody !== undefined && b.markdownBody !== a.markdownBody) || (b.categoryId !== undefined && b.categoryId !== a.categoryId);

async function lockOwner(tx: Tx, accountId: string) {
  await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "accounts" WHERE "id" = ${accountId}::uuid FOR UPDATE`);
}
async function ensureCategory(tx: Tx, accountId: string, categoryId?: string | null) {
  if (categoryId && !await tx.knowledgeCategory.findFirst({ where: { id: categoryId, accountId, archivedAt: null } })) throw missing();
}
async function syncTags(tx: Tx, accountId: string, articleId: string, names: string[]) {
  const unique = [...new Map(names.map((name) => [normalized(name), name.trim()])).values()];
  const rows = await Promise.all(unique.map(async (name) => {
    const normalizedName = normalized(name);
    const existing = await tx.knowledgeTag.findFirst({ where: { accountId, normalizedName }, select: { id: true } });
    return existing ?? tx.knowledgeTag.create({ data: { accountId, name, normalizedName }, select: { id: true } });
  }));
  await tx.knowledgeArticleTag.deleteMany({ where: { accountId, articleId } });
  if (rows.length) await tx.knowledgeArticleTag.createMany({ data: rows.map(({ id }) => ({ accountId, articleId, tagId: id })) });
}
async function syncLinks(tx: Tx, accountId: string, articleId: string, body: string, sourcePath: string | null = null) {
  const parsed = [
    ...extractWikiLinks(body).map((link) => ({ ...link, sourcePath: null as string | null })),
    ...(sourcePath ? extractRelativeMarkdownLinks(body).map((link) => ({ targetTitle: articleTitleFromPath(link.source), displayText: link.displayText, sourcePosition: link.sourcePosition, sourcePath: resolveVaultArticlePath(sourcePath, link.source) })) : []),
  ];
  if (parsed.length > MAX_LINKS_PER_ARTICLE) throw new HttpError(422, 'KNOWLEDGE_LINK_LIMIT', 'An article may contain at most 500 indexed internal links.');
  await tx.knowledgeArticleLink.deleteMany({ where: { accountId, sourceArticleId: articleId } });
  if (!parsed.length) return;
  const titles = [...new Set(parsed.map((link) => link.targetTitle))];
  const paths = [...new Set(parsed.flatMap((link) => link.sourcePath ? [link.sourcePath] : []))];
  const candidates = await tx.knowledgeArticle.findMany({ where: { accountId, OR: [{ title: { in: titles, mode: 'insensitive' } }, ...(paths.length ? [{ sourcePath: { in: paths } }] : [])] }, select: { id: true, title: true, sourcePath: true } });
  const byTitle = new Map<string, typeof candidates>();
  const byPath = new Map(candidates.flatMap((candidate) => candidate.sourcePath ? [[candidate.sourcePath, candidate] as const] : []));
  for (const candidate of candidates) {
    const key = normalized(candidate.title);
    byTitle.set(key, [...(byTitle.get(key) ?? []), candidate]);
  }
  await tx.knowledgeArticleLink.createMany({ data: parsed.map((link) => {
    const matches = link.sourcePath && byPath.has(link.sourcePath) ? [byPath.get(link.sourcePath)!] : (byTitle.get(normalized(link.targetTitle)) ?? []).filter((candidate) => candidate.id !== articleId);
    const safeMatches = matches.filter((candidate) => candidate.id !== articleId);
    return {
      accountId, sourceArticleId: articleId, targetArticleId: safeMatches.length === 1 ? safeMatches[0]!.id : null,
      targetTitle: link.targetTitle, displayText: link.displayText, sourcePosition: link.sourcePosition,
    };
  }) });
}
async function writeRevision(tx: Tx, accountId: string, articleId: string, title: string, summary: string | null, markdownBody: string, categoryId: string | null, changeNote?: string | null) {
  const [last, category, tags] = await Promise.all([
    tx.knowledgeArticleRevision.findFirst({ where: { accountId, articleId }, orderBy: { revision: 'desc' }, select: { revision: true } }),
    categoryId ? tx.knowledgeCategory.findFirst({ where: { accountId, id: categoryId }, select: { name: true } }) : null,
    tx.knowledgeArticleTag.findMany({ where: { accountId, articleId }, include: { tag: { select: { name: true } } }, orderBy: { tag: { name: 'asc' } } }),
  ]);
  await tx.knowledgeArticleRevision.create({ data: {
    accountId, articleId, revision: (last?.revision ?? 0) + 1, title, summary, markdownBody,
    categoryId, categoryNameSnapshot: category?.name ?? null, tagsSnapshot: tags.map(({ tag }) => tag.name),
    ...(changeNote ? { changeNote } : {}),
  } });
}
const articleInclude = {
  category: { select: { id: true, name: true, parentId: true } },
  tags: { include: { tag: { select: { id: true, name: true } } }, orderBy: { tag: { name: 'asc' as const } } },
  outgoingLinks: { include: { target: { select: { id: true, title: true, archivedAt: true } } }, orderBy: { sourcePosition: 'asc' as const } },
  incomingLinks: { include: { source: { select: { id: true, title: true, archivedAt: true } } } },
  attachments: { select: { id: true, originalName: true, mediaType: true, byteSize: true, sha256: true, createdAt: true }, orderBy: { createdAt: 'asc' as const } },
};
const exportArticleInclude = {
  tags: { include: { tag: { select: { id: true, name: true } } }, orderBy: { tag: { name: 'asc' as const } } },
  attachments: { select: { id: true, originalName: true, mediaType: true, byteSize: true, sha256: true, createdAt: true }, orderBy: { createdAt: 'asc' as const } },
} satisfies Prisma.KnowledgeArticleInclude;

interface SearchCursor { exact: number; prefix: number; rank: number; updatedAt: string; id: string; }
function decodeSearchCursor(token: string): SearchCursor {
  try {
    const value = JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as Partial<SearchCursor>;
    if ((value.exact !== 0 && value.exact !== 1) || (value.prefix !== 0 && value.prefix !== 1) || typeof value.rank !== 'number' || typeof value.updatedAt !== 'string' || typeof value.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(value.id) || !Number.isFinite(Date.parse(value.updatedAt))) throw new Error();
    return value as SearchCursor;
  } catch { throw new HttpError(422, 'KNOWLEDGE_CURSOR_INVALID', 'The article cursor is invalid.'); }
}
function encodeSearchCursor(value: SearchCursor) { return Buffer.from(JSON.stringify(value)).toString('base64url'); }
export async function listArticles(accountId: string, query: { q?: string; categoryId?: string; tag?: string; favorite?: 'true' | 'false'; archived: 'true' | 'false'; cursor?: string; limit: number }) {
  const q = query.q?.normalize('NFC').trim() || null;
  const exact = q ? Prisma.sql`CASE WHEN lower(article."title") = lower(${q}) THEN 0 ELSE 1 END` : Prisma.sql`1`;
  const prefix = q ? Prisma.sql`CASE WHEN left(lower(article."title"), char_length(${q})) = lower(${q}) THEN 0 ELSE 1 END` : Prisma.sql`1`;
  const rank = q ? Prisma.sql`ts_rank(to_tsvector('simple', coalesce(article."title", '') || ' ' || coalesce(article."summary", '') || ' ' || article."markdown_body"), websearch_to_tsquery('simple', ${q}))` : Prisma.sql`0::real`;
  const conditions: Prisma.Sql[] = [Prisma.sql`article."account_id" = ${accountId}::uuid`];
  conditions.push(query.archived === 'true' ? Prisma.sql`article."archived_at" IS NOT NULL` : Prisma.sql`article."archived_at" IS NULL`);
  if (query.categoryId) conditions.push(Prisma.sql`article."category_id" = ${query.categoryId}::uuid`);
  if (query.favorite) conditions.push(Prisma.sql`article."is_favorite" = ${query.favorite === 'true'}`);
  if (query.tag) conditions.push(Prisma.sql`EXISTS (SELECT 1 FROM "knowledge_article_tags" article_tag JOIN "knowledge_tags" tag ON tag."account_id" = article_tag."account_id" AND tag."id" = article_tag."tag_id" WHERE article_tag."account_id" = article."account_id" AND article_tag."article_id" = article."id" AND tag."normalized_name" = ${normalized(query.tag)})`);
  if (q) conditions.push(Prisma.sql`(position(lower(${q}) in lower(article."title")) > 0 OR position(lower(${q}) in lower(coalesce(article."summary", ''))) > 0 OR position(lower(${q}) in lower(article."markdown_body")) > 0 OR to_tsvector('simple', coalesce(article."title", '') || ' ' || coalesce(article."summary", '') || ' ' || article."markdown_body") @@ websearch_to_tsquery('simple', ${q}) OR EXISTS (SELECT 1 FROM "knowledge_article_tags" article_tag JOIN "knowledge_tags" tag ON tag."account_id" = article_tag."account_id" AND tag."id" = article_tag."tag_id" WHERE article_tag."account_id" = article."account_id" AND article_tag."article_id" = article."id" AND position(lower(${q}) in lower(tag."name")) > 0) OR EXISTS (SELECT 1 FROM "knowledge_categories" category WHERE category."account_id" = article."account_id" AND category."id" = article."category_id" AND position(lower(${q}) in lower(category."name")) > 0))`);
  if (query.cursor) {
    const cursor = decodeSearchCursor(query.cursor);
    conditions.push(Prisma.sql`(${exact} > ${cursor.exact} OR (${exact} = ${cursor.exact} AND ${prefix} > ${cursor.prefix}) OR (${exact} = ${cursor.exact} AND ${prefix} = ${cursor.prefix} AND ${rank} < ${cursor.rank}) OR (${exact} = ${cursor.exact} AND ${prefix} = ${cursor.prefix} AND ${rank} = ${cursor.rank} AND article."updated_at" < ${new Date(cursor.updatedAt)}) OR (${exact} = ${cursor.exact} AND ${prefix} = ${cursor.prefix} AND ${rank} = ${cursor.rank} AND article."updated_at" = ${new Date(cursor.updatedAt)} AND article."id" > ${cursor.id}::uuid))`);
  }
  const ids = await prisma.$queryRaw<Array<{ id: string; exact: number; prefix: number; rank: number; updatedAt: Date }>>(Prisma.sql`SELECT article."id", ${exact} AS "exact", ${prefix} AS "prefix", ${rank} AS "rank", article."updated_at" AS "updatedAt" FROM "knowledge_articles" article WHERE ${Prisma.join(conditions, ' AND ')} ORDER BY ${exact} ASC, ${prefix} ASC, ${rank} DESC, article."updated_at" DESC, article."id" ASC LIMIT ${query.limit + 1}`);
  const page = ids.slice(0, query.limit);
  const rows = page.length ? await prisma.knowledgeArticle.findMany({
    where: { accountId, id: { in: page.map((row) => row.id) } },
    select: { id: true, title: true, categoryId: true, isFavorite: true, archivedAt: true, updatedAt: true, category: { select: { id: true, name: true, parentId: true } } },
  }) : [];
  const rowById = new Map(rows.map((row) => [row.id, row]));
  const articles = page.flatMap((row) => { const article = rowById.get(row.id); return article ? [article] : []; });
  const last = page.at(-1);
  const nextCursor = ids.length > query.limit && last ? encodeSearchCursor({ exact: last.exact, prefix: last.prefix, rank: last.rank, updatedAt: last.updatedAt.toISOString(), id: last.id }) : null;
  return { articles, nextCursor };
}
export async function getArticle(accountId: string, id: string) {
  const article = await prisma.knowledgeArticle.findFirst({ where: { accountId, id }, include: articleInclude });
  if (!article) throw missing();
  return article;
}
export async function createArticle(accountId: string, input: { title: string; summary?: string | null; markdownBody?: string; categoryId?: string | null; tags?: string[]; sourcePath?: string | null }) {
  return prisma.$transaction(async (tx) => {
    await lockOwner(tx, accountId);
    await ensureCategory(tx, accountId, input.categoryId);
    const article = await tx.knowledgeArticle.create({ data: {
      accountId, title: input.title, summary: input.summary ?? null, markdownBody: input.markdownBody ?? '',
      categoryId: input.categoryId ?? null, sourcePath: input.sourcePath ?? null,
    } });
    await syncTags(tx, accountId, article.id, input.tags ?? []);
    await syncLinks(tx, accountId, article.id, article.markdownBody, article.sourcePath);
    await writeRevision(tx, accountId, article.id, article.title, article.summary, article.markdownBody, article.categoryId);
    return tx.knowledgeArticle.findFirstOrThrow({ where: { id: article.id, accountId }, include: articleInclude });
  });
}
export async function updateArticle(accountId: string, id: string, input: { expectedUpdatedAt: string; changeNote?: string | null; title?: string; summary?: string | null; markdownBody?: string; categoryId?: string | null; tags?: string[]; isFavorite?: boolean }) {
  return prisma.$transaction(async (tx) => {
    await lockOwner(tx, accountId);
    const current = await tx.knowledgeArticle.findFirst({ where: { id, accountId }, include: { tags: { include: { tag: { select: { normalizedName: true } } } } } });
    if (!current) throw missing();
    const expected = new Date(input.expectedUpdatedAt);
    if (current.updatedAt.getTime() !== expected.getTime()) throw conflict();
    if (input.categoryId !== undefined && input.categoryId !== current.categoryId) await ensureCategory(tx, accountId, input.categoryId);
    const existingTags = current.tags.map(({ tag }) => tag.normalizedName).sort();
    const incomingTags = input.tags?.map(normalized).sort();
    const changedContent = textChanged(current, input) || (incomingTags !== undefined && JSON.stringify(existingTags) !== JSON.stringify(incomingTags));
    const updated = await tx.knowledgeArticle.updateMany({
      where: { id, accountId, updatedAt: expected },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}), ...(input.summary !== undefined ? { summary: input.summary } : {}),
        ...(input.markdownBody !== undefined ? { markdownBody: input.markdownBody } : {}), ...(input.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
        ...(input.isFavorite !== undefined ? { isFavorite: input.isFavorite } : {}), updatedAt: new Date(Math.max(Date.now(), current.updatedAt.getTime() + 1)),
      },
    });
    if (!updated.count) throw conflict();
    if (input.tags !== undefined) await syncTags(tx, accountId, id, input.tags);
    const fresh = await tx.knowledgeArticle.findFirstOrThrow({ where: { id, accountId } });
    if (input.markdownBody !== undefined || input.title !== undefined) await syncLinks(tx, accountId, id, fresh.markdownBody, fresh.sourcePath);
    if (changedContent) await writeRevision(tx, accountId, id, fresh.title, fresh.summary, fresh.markdownBody, fresh.categoryId, input.changeNote);
    return tx.knowledgeArticle.findFirstOrThrow({ where: { id, accountId }, include: articleInclude });
  });
}
export async function setArticleArchived(accountId: string, id: string, expectedUpdatedAt: string, archived: boolean) {
  const expected = new Date(expectedUpdatedAt);
  const result = await prisma.knowledgeArticle.updateMany({ where: { id, accountId, updatedAt: expected }, data: { archivedAt: archived ? new Date() : null, updatedAt: new Date(Math.max(Date.now(), expected.getTime() + 1)) } });
  if (!result.count) throw conflict();
  return getArticle(accountId, id);
}
export async function listRevisions(accountId: string, id: string) {
  if (!await prisma.knowledgeArticle.findFirst({ where: { accountId, id }, select: { id: true } })) throw missing();
  return prisma.knowledgeArticleRevision.findMany({ where: { accountId, articleId: id }, orderBy: { revision: 'desc' }, take: 100 });
}
export async function restoreRevision(accountId: string, articleId: string, revisionId: string, expectedUpdatedAt: string) {
  const revision = await prisma.knowledgeArticleRevision.findFirst({ where: { accountId, articleId, id: revisionId } });
  if (!revision) throw missing();
  const tags = revision.tagsSnapshot;
  return updateArticle(accountId, articleId, {
    expectedUpdatedAt, title: revision.title, summary: revision.summary, markdownBody: revision.markdownBody,
    categoryId: revision.categoryId, tags, changeNote: `Restored from revision ${revision.revision}`,
  });
}
export async function listCategories(accountId: string, take?: number) {
  return prisma.knowledgeCategory.findMany({ where: { accountId }, ...(take ? { take } : {}), include: { _count: { select: { articles: true, children: true } } }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
}
export async function createCategory(accountId: string, input: { name: string; parentId?: string | null; sortOrder: number }) {
  return prisma.$transaction(async (tx) => {
    await lockOwner(tx, accountId);
    if (input.parentId && !await tx.knowledgeCategory.findFirst({ where: { accountId, id: input.parentId, archivedAt: null } })) throw missing();
    return tx.knowledgeCategory.create({ data: { accountId, ...input, parentId: input.parentId ?? null } });
  });
}
export async function updateCategory(accountId: string, id: string, input: { expectedUpdatedAt: string; name?: string; parentId?: string | null; sortOrder?: number }) {
  return prisma.$transaction(async (tx) => {
    await lockOwner(tx, accountId);
    const current = await tx.knowledgeCategory.findFirst({ where: { accountId, id } });
    if (!current) throw missing();
    if (current.updatedAt.getTime() !== new Date(input.expectedUpdatedAt).getTime()) throw conflict();
    if (input.parentId === id) throw new HttpError(422, 'KNOWLEDGE_CATEGORY_CYCLE', 'A category cannot be its own parent.');
    let parentDepth = 0;
    if (input.parentId) {
      let parent = await tx.knowledgeCategory.findFirst({ where: { accountId, id: input.parentId }, select: { id: true, parentId: true } });
      if (!parent) throw missing();
      while (parent) {
        if (parent.id === id) throw new HttpError(422, 'KNOWLEDGE_CATEGORY_CYCLE', 'Category moves cannot create a cycle.');
        parentDepth++;
        if (parentDepth >= 8) throw new HttpError(422, 'KNOWLEDGE_CATEGORY_DEPTH', 'Category nesting is limited to eight levels.');
        parent = parent.parentId ? await tx.knowledgeCategory.findFirst({ where: { accountId, id: parent.parentId }, select: { id: true, parentId: true } }) : null;
      }
    }
    if (input.parentId !== undefined) {
      const rows = await tx.knowledgeCategory.findMany({ where: { accountId }, select: { id: true, parentId: true } });
      const children = new Map<string, string[]>();
      for (const row of rows) if (row.parentId) children.set(row.parentId, [...(children.get(row.parentId) ?? []), row.id]);
      const queue = [{ id, depth: 0 }]; const seen = new Set([id]); let descendantDepth = 0;
      for (let index = 0; index < queue.length; index++) {
        const node = queue[index]!;
        for (const childId of children.get(node.id) ?? []) if (!seen.has(childId)) { seen.add(childId); const depth = node.depth + 1; descendantDepth = Math.max(descendantDepth, depth); queue.push({ id: childId, depth }); }
      }
      if (parentDepth + 1 + descendantDepth > 8) throw new HttpError(422, 'KNOWLEDGE_CATEGORY_DEPTH', 'Moving this category would exceed the eight-level nesting limit.');
    }
    const update = await tx.knowledgeCategory.updateMany({ where: { accountId, id, updatedAt: current.updatedAt }, data: {
      ...(input.name !== undefined ? { name: input.name } : {}), ...(input.parentId !== undefined ? { parentId: input.parentId } : {}),
      ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}), updatedAt: new Date(Math.max(Date.now(), current.updatedAt.getTime() + 1)),
    } });
    if (!update.count) throw conflict();
    return tx.knowledgeCategory.findFirstOrThrow({ where: { accountId, id }, include: { _count: { select: { articles: true, children: true } } } });
  });
}
export async function setCategoryArchived(accountId: string, id: string, expectedUpdatedAt: string, archived: boolean) {
  return prisma.$transaction(async (tx) => {
    await lockOwner(tx, accountId);
    const category = await tx.knowledgeCategory.findFirst({ where: { accountId, id } });
    if (!category || category.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime()) throw conflict();
    if (archived && await tx.knowledgeCategory.count({ where: { accountId, parentId: id, archivedAt: null } })) throw new HttpError(409, 'KNOWLEDGE_CATEGORY_HAS_ACTIVE_CHILDREN', 'Archive subcategories before archiving this category.');
    const updated = await tx.knowledgeCategory.updateMany({ where: { accountId, id, updatedAt: category.updatedAt }, data: { archivedAt: archived ? new Date() : null, updatedAt: new Date(Math.max(Date.now(), category.updatedAt.getTime() + 1)) } });
    if (!updated.count) throw conflict();
    return tx.knowledgeCategory.findFirstOrThrow({ where: { accountId, id } });
  });
}
export async function listTags(accountId: string) {
  return prisma.knowledgeTag.findMany({ where: { accountId }, include: { _count: { select: { articles: true } } }, orderBy: { name: 'asc' } });
}
export async function createTag(accountId: string, name: string) {
  try { return await prisma.knowledgeTag.create({ data: { accountId, name, normalizedName: normalized(name) } }); }
  catch (error) { if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') throw new HttpError(409, 'KNOWLEDGE_TAG_EXISTS', 'That tag already exists.'); throw error; }
}
export async function listArticleLinks(accountId: string, id: string) {
  if (!await prisma.knowledgeArticle.findFirst({ where: { accountId, id }, select: { id: true } })) throw missing();
  const [outgoing, incoming] = await Promise.all([
    prisma.knowledgeArticleLink.findMany({ where: { accountId, sourceArticleId: id }, include: { target: { select: { id: true, title: true, archivedAt: true } } }, orderBy: { sourcePosition: 'asc' } }),
    prisma.knowledgeArticleLink.findMany({ where: { accountId, targetArticleId: id }, include: { source: { select: { id: true, title: true, archivedAt: true } } } }),
  ]);
  return { outgoing, incoming };
}
export async function resolveArticleLink(accountId: string, articleId: string, linkId: string, targetArticleId: string, expectedUpdatedAt: string) {
  return prisma.$transaction(async (tx) => {
    await lockOwner(tx, accountId);
    const source = await tx.knowledgeArticle.findFirst({ where: { accountId, id: articleId }, select: { id: true, updatedAt: true } });
    const target = await tx.knowledgeArticle.findFirst({ where: { accountId, id: targetArticleId }, select: { id: true } });
    const link = await tx.knowledgeArticleLink.findFirst({ where: { accountId, id: linkId, sourceArticleId: articleId, targetArticleId: null } });
    if (!source || !target || !link || source.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime()) throw conflict();
    if (source.id === target.id) throw new HttpError(422, 'KNOWLEDGE_LINK_SELF', 'An article cannot link to itself.');
    const matches = await tx.knowledgeArticle.findMany({ where: { accountId, title: { equals: link.targetTitle, mode: 'insensitive' } }, select: { id: true } });
    if (matches.length > 1 || (matches.length === 1 && matches[0]!.id !== target.id)) throw new HttpError(409, 'KNOWLEDGE_LINK_AMBIGUOUS', 'The link target does not uniquely match. Rename or resolve the target explicitly.');
    await tx.knowledgeArticleLink.update({ where: { id: linkId }, data: { targetArticleId } });
    return tx.knowledgeArticleLink.findFirstOrThrow({ where: { id: linkId, accountId }, include: { target: { select: { id: true, title: true, archivedAt: true } } } });
  });
}

export async function uploadAttachment(accountId: string, articleId: string, expectedUpdatedAt: string, bytes: Uint8Array, claimedType: string, originalName: string) {
  const article = await prisma.knowledgeArticle.findFirst({ where: { accountId, id: articleId }, select: { id: true, updatedAt: true } });
  if (!article) throw missing();
  if (article.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime()) throw conflict();
  const usage = await prisma.knowledgeAttachment.aggregate({ where: { accountId }, _sum: { byteSize: true } });
  if ((usage._sum.byteSize ?? 0) + bytes.byteLength > env.KNOWLEDGE_STORAGE_QUOTA_BYTES) throw new HttpError(413, 'KNOWLEDGE_STORAGE_QUOTA', 'The Knowledge image storage quota would be exceeded.');
  const stored = await writeImage(bytes, claimedType, originalName, env.KNOWLEDGE_MAX_UPLOAD_BYTES);
  try {
    return await prisma.$transaction(async (tx) => {
      await lockOwner(tx, accountId);
      const current = await tx.knowledgeArticle.findFirst({ where: { id: articleId, accountId }, select: { id: true, updatedAt: true } });
      if (!current || current.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime()) throw conflict();
      const currentUsage = await tx.knowledgeAttachment.aggregate({ where: { accountId }, _sum: { byteSize: true } });
      if ((currentUsage._sum.byteSize ?? 0) + stored.byteSize > env.KNOWLEDGE_STORAGE_QUOTA_BYTES) throw new HttpError(413, 'KNOWLEDGE_STORAGE_QUOTA', 'The Knowledge image storage quota would be exceeded.');
      return tx.knowledgeAttachment.create({ data: { accountId, articleId, ...stored } });
    });
  } catch (error) { await removeStoredImage(stored.storageKey); throw error; }
}
export async function getAttachment(accountId: string, attachmentId: string) {
  const attachment = await prisma.knowledgeAttachment.findFirst({ where: { accountId, id: attachmentId }, select: { storageKey: true, mediaType: true, byteSize: true, originalName: true } });
  if (!attachment) throw new HttpError(404, 'KNOWLEDGE_ATTACHMENT_NOT_FOUND', 'Image not found.');
  return { ...attachment, bytes: await (await import('./storage.js')).readImage(attachment.storageKey, attachment.byteSize) };
}

export function buildImportPlan(files: Array<{ path: string; content: string }>, images: Array<{ path: string; base64: string; mediaType: string }> = []) {
  const normalizedFiles = files.map((file) => ({ ...file, path: normalizeImportPath(file.path) }));
  if (normalizedFiles.some((file) => !file.path)) throw new HttpError(422, 'KNOWLEDGE_IMPORT_PATH', 'Import contains an unsupported or unsafe path.');
  const paths = normalizedFiles.map((file) => file.path!);
  if (new Set(paths).size !== paths.length) throw new HttpError(422, 'KNOWLEDGE_IMPORT_DUPLICATE_PATH', 'Import contains duplicate paths.');
  const markdownFiles = normalizedFiles.filter((file) => file.path!.toLowerCase().endsWith('.md'));
  const linkCount = markdownFiles.reduce((sum, file) => sum + extractWikiLinks(file.content).length + extractRelativeMarkdownLinks(file.content).length, 0);
  if (linkCount > MAX_IMPORT_LINKS) throw new HttpError(413, 'KNOWLEDGE_IMPORT_LINK_LIMIT', 'The import contains too many internal links to process safely.');
  const categories = [...new Set(markdownFiles.flatMap((file) => { const segments = file.path!.split('/').slice(0, -1); return segments.map((_segment, index) => segments.slice(0, index + 1).join('/')); }))];
  const tags = new Set(markdownFiles.flatMap((file) => extractFrontmatterTags(file.content)));
  const imagePaths = images.map(({ path }) => path);
  if (imagePaths.some((path) => !path || path.startsWith('/') || path.includes('\\') || path.split('/').some((part) => !part || part === '.' || part === '..' || part.startsWith('.')) || !/\.(?:png|jpe?g|webp)$/i.test(path))) throw new HttpError(422, 'KNOWLEDGE_IMPORT_IMAGE_PATH', 'Import contains an unsupported or unsafe image path.');
  if (new Set(imagePaths).size !== imagePaths.length) throw new HttpError(422, 'KNOWLEDGE_IMPORT_DUPLICATE_PATH', 'Import contains duplicate image paths.');
  for (const image of images) { const bytes = Buffer.from(image.base64, 'base64'); if (bytes.toString('base64') !== image.base64 || detectImageType(bytes) !== image.mediaType) throw new HttpError(422, 'KNOWLEDGE_IMPORT_IMAGE_INVALID', 'An imported image is invalid or does not match its declared format.'); }
  const body = JSON.stringify({ files: markdownFiles.map(({ path, content }) => ({ path, content })), images: images.map(({ path, base64, mediaType }) => ({ path, base64, mediaType })) });
  const planHash = createHash('sha256').update(body).digest('hex');
  const expandedBytes = markdownFiles.reduce((sum, file) => sum + Buffer.byteLength(file.content, 'utf8'), 0) + images.reduce((sum, image) => sum + Buffer.from(image.base64, 'base64').byteLength, 0);
  return { files: markdownFiles.map((file) => ({ path: file.path!, title: articleTitleFromPath(file.path!), content: file.content })), images, categories, tags: [...tags].sort(), planHash, estimatedBytes: expandedBytes, unsupported: normalizedFiles.length - markdownFiles.length };
}
export async function previewImport(accountId: string, files: Array<{ path: string; content: string }>, images: Array<{ path: string; base64: string; mediaType: string }> = []) {
  const plan = buildImportPlan(files, images);
  const existing = await prisma.knowledgeArticle.findMany({ where: { accountId, sourcePath: { in: plan.files.map((file) => file.path) } }, select: { sourcePath: true, title: true } });
  const duplicatePaths = new Set(existing.map((article) => article.sourcePath));
  const linkedImages = new Set(plan.files.flatMap((file) => extractImageReferences(file.content).map((reference) => resolveVaultImagePath(file.path, reference.source, reference.kind)).filter((path): path is string => path !== null)));
  const parsedLinks = plan.files.flatMap((file) => [
    ...extractWikiLinks(file.content).map((link) => ({ sourcePath: file.path, targetTitle: link.targetTitle, targetPath: null as string | null, displayText: link.displayText })),
    ...extractRelativeMarkdownLinks(file.content).map((link) => ({ sourcePath: file.path, targetTitle: articleTitleFromPath(link.source), targetPath: resolveVaultArticlePath(file.path, link.source), displayText: link.displayText })),
  ]);
  const titles = [...new Set(parsedLinks.map((link) => link.targetTitle))];
  const titleMatches = titles.length ? await prisma.knowledgeArticle.findMany({ where: { accountId, title: { in: titles, mode: 'insensitive' } }, select: { title: true, sourcePath: true } }) : [];
  const importedTitleCounts = new Map<string, number>();
  for (const file of plan.files) if (!duplicatePaths.has(file.path)) importedTitleCounts.set(normalized(file.title), (importedTitleCounts.get(normalized(file.title)) ?? 0) + 1);
  const unresolvedLinks: typeof parsedLinks = [];
  const ambiguousLinks: typeof parsedLinks = [];
  for (const link of parsedLinks) {
    if (link.targetPath && (plan.files.some((file) => file.path === link.targetPath) || existing.some((item) => item.sourcePath === link.targetPath))) continue;
    const matches = titleMatches.filter((item) => normalized(item.title) === normalized(link.targetTitle)).length + (importedTitleCounts.get(normalized(link.targetTitle)) ?? 0);
    if (matches > 1) ambiguousLinks.push(link); else if (matches === 0) unresolvedLinks.push(link);
  }
  return {
    ...plan,
    images: plan.images.map((image) => ({ path: image.path, mediaType: image.mediaType, byteSize: Buffer.from(image.base64, 'base64').byteLength, referenced: linkedImages.has(image.path) })),
    duplicates: existing.map((article) => ({ path: article.sourcePath, title: article.title })),
    createCount: plan.files.filter((file) => !duplicatePaths.has(file.path)).length,
    unresolvedLinks, ambiguousLinks,
  };
}
export async function commitImport(accountId: string, files: Array<{ path: string; content: string }>, images: Array<{ path: string; base64: string; mediaType: string }>, expectedPlanHash: string) {
  const plan = buildImportPlan(files, images);
  if (plan.planHash !== expectedPlanHash) throw conflict();
  const writtenKeys: string[] = [];
  try { return await prisma.$transaction(async (tx) => {
    await lockOwner(tx, accountId);
    const storedUsage = await tx.knowledgeAttachment.aggregate({ where: { accountId }, _sum: { byteSize: true } });
    let importedBytes = 0;
    const created: string[] = [];
    for (const file of plan.files) {
      const already = await tx.knowledgeArticle.findFirst({ where: { accountId, sourcePath: file.path }, select: { id: true } });
      if (already) continue;
      const directory = file.path.split('/').slice(0, -1).join('/');
      let categoryId: string | null = null;
      if (directory) {
        let parentId: string | null = null;
        let prefix = '';
        for (const part of directory.split('/')) {
          prefix = prefix ? `${prefix}/${part}` : part;
          let category: { id: string } | null = await tx.knowledgeCategory.findFirst({ where: { accountId, name: part, parentId }, select: { id: true } });
          if (!category) category = await tx.knowledgeCategory.create({ data: { accountId, name: part, parentId }, select: { id: true } });
          parentId = category.id; categoryId = category.id;
        }
      }
      let markdownBody = file.content;
      const refs = extractImageReferences(file.content);
      const assets = new Map<string, { bytes: Buffer; type: string }>();
      for (const reference of refs) {
        const path = resolveVaultImagePath(file.path, reference.source, reference.kind);
        let image = path ? plan.images.find((asset) => asset.path === path) : undefined;
        if (!image) {
          const byName = plan.images.filter((asset) => asset.path.split('/').at(-1)?.toLowerCase() === reference.source.split('/').at(-1)?.toLowerCase());
          if (byName.length === 1) image = byName[0];
        }
        if (!image) continue;
        assets.set(image.path, { bytes: Buffer.from(image.base64, 'base64'), type: image.mediaType });
      }
      importedBytes += [...assets.values()].reduce((sum, image) => sum + image.bytes.byteLength, 0);
      if ((storedUsage._sum.byteSize ?? 0) + importedBytes > env.KNOWLEDGE_STORAGE_QUOTA_BYTES) throw new HttpError(413, 'KNOWLEDGE_STORAGE_QUOTA', 'The Knowledge image storage quota would be exceeded.');
      const article = await tx.knowledgeArticle.create({ data: { accountId, title: file.title, markdownBody, categoryId, sourcePath: file.path, sourceMetadata: { importedFrom: 'obsidian', originalPath: file.path } } });
      created.push(article.id);
      const imageIds = new Map<string, string>();
      for (const [imagePath, image] of assets) {
        const stored = await writeImage(image.bytes, image.type, imagePath.split('/').at(-1) ?? 'image');
        writtenKeys.push(stored.storageKey);
        const attachment = await tx.knowledgeAttachment.create({ data: { accountId, articleId: article.id, ...stored } });
        imageIds.set(imagePath, attachment.id);
      }
      for (const [imagePath, attachmentId] of imageIds) {
        const name = imagePath.split('/').at(-1) ?? 'image';
        for (const reference of refs) {
          const resolved = resolveVaultImagePath(file.path, reference.source, reference.kind);
          const basenameMatches = resolved ? [] : plan.images.filter((asset) => asset.path.split('/').at(-1)?.toLowerCase() === reference.source.split('/').at(-1)?.toLowerCase());
          const matches = resolved === imagePath || (!resolved && basenameMatches.length === 1 && basenameMatches[0]!.path === imagePath);
          if (matches) markdownBody = replaceMarkdownImageReference(markdownBody, reference.source, `/api/v1/knowledge/attachments/${attachmentId}`, name);
        }
      }
      if (markdownBody !== article.markdownBody) await tx.knowledgeArticle.update({ where: { id: article.id }, data: { markdownBody, updatedAt: new Date() } });
      const tagsFromFrontmatter = extractFrontmatterTags(file.content);
      await syncTags(tx, accountId, article.id, tagsFromFrontmatter);
      await syncLinks(tx, accountId, article.id, markdownBody, file.path);
      await writeRevision(tx, accountId, article.id, article.title, null, markdownBody, categoryId, 'Imported from Obsidian');
    }
    for (const articleId of created) {
      const importedArticle = await tx.knowledgeArticle.findFirstOrThrow({ where: { accountId, id: articleId }, select: { markdownBody: true, sourcePath: true } });
      await syncLinks(tx, accountId, articleId, importedArticle.markdownBody, importedArticle.sourcePath);
    }
    return { imported: created.length, skippedExisting: plan.files.length - created.length, articleIds: created };
  }, { maxWait: 5_000, timeout: 30_000 }); } catch (error) { await Promise.all(writtenKeys.map(removeStoredImage)); throw error; }
}
export async function exportArticles(accountId: string, options: { articleIds?: string[]; categoryId?: string; includeArchived: 'true' | 'false' }) {
  let categoryIds: string[] | undefined;
  if (options.categoryId) {
    const categories = await prisma.knowledgeCategory.findMany({ where: { accountId }, select: { id: true, parentId: true }, take: MAX_ARCHIVE_FILES + 1 });
    if (categories.length > MAX_ARCHIVE_FILES) throw new HttpError(413, 'KNOWLEDGE_EXPORT_CATEGORY_COUNT', 'The selected export has too many categories to package safely.');
    if (!categories.some((category) => category.id === options.categoryId)) throw missing();
    const seen = new Set([options.categoryId]);
    const queue = [options.categoryId];
    for (let index = 0; index < queue.length; index++) {
      const parentId = queue[index]!;
      for (const child of categories.filter((category) => category.parentId === parentId)) if (!seen.has(child.id)) { seen.add(child.id); queue.push(child.id); }
    }
    categoryIds = [...seen];
  }
  const where = { accountId, archivedAt: options.includeArchived === 'true' ? undefined : null, ...(options.articleIds ? { id: { in: options.articleIds } } : {}), ...(categoryIds ? { categoryId: { in: categoryIds } } : {}) };
  const articles: Prisma.KnowledgeArticleGetPayload<{ include: typeof exportArticleInclude }>[] = [];
  let cursorId: string | undefined;
  let files = 0;
  let expandedBytes = 0;
  const batchSize = 20;
  while (true) {
    const batch = await prisma.knowledgeArticle.findMany({
      where, include: exportArticleInclude, orderBy: [{ sourcePath: 'asc' }, { title: 'asc' }, { id: 'asc' }], take: batchSize,
      ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
    });
    for (const article of batch) {
      files += 1 + article.attachments.length;
      expandedBytes += Buffer.byteLength(article.title + article.markdownBody, 'utf8') + article.attachments.reduce((sum, attachment) => sum + attachment.byteSize, 0);
      if (files > MAX_ARCHIVE_FILES) throw new HttpError(413, 'KNOWLEDGE_EXPORT_FILE_COUNT', 'The selected export exceeds the 500-file limit.');
      if (expandedBytes > MAX_EXPANDED_BYTES) throw new HttpError(413, 'KNOWLEDGE_EXPORT_SIZE', 'The selected export exceeds the 20 MB expanded-size limit.');
      articles.push(article);
    }
    if (batch.length < batchSize) break;
    cursorId = batch.at(-1)!.id;
  }
  return articles;
}
export function importFileHash(content: Uint8Array): string { return createHash('sha256').update(content).digest('hex'); }
export function newKnowledgeId(): string { return randomUUID(); }
