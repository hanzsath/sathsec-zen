import { apiRequest, ApiError, refreshCsrfToken } from '../../services/api';

export interface KnowledgeTag { id: string; name: string; }
export interface KnowledgeCategory { id: string; name: string; parentId: string | null; sortOrder: number; archivedAt: string | null; updatedAt: string; _count: { articles: number; children: number }; }
export interface KnowledgeLink { id: string; targetTitle: string; displayText: string | null; targetArticleId: string | null; target?: { id: string; title: string; archivedAt: string | null } | null; source?: { id: string; title: string; archivedAt: string | null }; }
export interface KnowledgeArticle {
  id: string; title: string; summary: string | null; markdownBody: string; categoryId: string | null; category: { id: string; name: string; parentId: string | null } | null;
  isFavorite: boolean; archivedAt: string | null; sourcePath: string | null; sourceMetadata: Record<string, unknown> | null; createdAt: string; updatedAt: string;
  tags: Array<{ tag: KnowledgeTag }>; outgoingLinks: KnowledgeLink[]; incomingLinks: KnowledgeLink[];
  attachments: Array<{ id: string; originalName: string; mediaType: string; byteSize: number; sha256: string; createdAt: string }>;
}
export type KnowledgeArticleListItem = Pick<KnowledgeArticle, 'id' | 'title' | 'categoryId' | 'category' | 'isFavorite' | 'archivedAt' | 'updatedAt'>;
export interface ArticleRevision { id: string; revision: number; title: string; summary: string | null; markdownBody: string; categoryId: string | null; categoryNameSnapshot: string | null; tagsSnapshot: string[]; changeNote: string | null; createdAt: string; }
export interface ImportPreview { planHash: string; unresolvedLinks: Array<{ sourcePath: string; targetTitle: string; displayText: string | null; targetPath: string | null }>; ambiguousLinks: Array<{ sourcePath: string; targetTitle: string; displayText: string | null; targetPath: string | null }>;  files: Array<{ path: string; title: string; content: string }>; images: Array<{ path: string; mediaType: string; byteSize: number; referenced: boolean }>; categories: string[]; tags: string[]; duplicates: Array<{ path: string; title: string }>; createCount: number; unsupported: number; estimatedBytes: number; }

async function privateFetch(path: string, init: RequestInit) {
  const csrf = await refreshCsrfToken();
  const response = await fetch(`/api/v1${path}`, { ...init, credentials: 'same-origin', headers: { Accept: 'application/json', 'X-CSRF-Token': csrf, ...init.headers } });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: { code?: string; message?: string } } | null;
    throw new ApiError(response.status, body?.error?.code ?? 'REQUEST_FAILED', body?.error?.message ?? 'The request could not be completed.');
  }
  return response;
}
const importHeaders = { 'Content-Type': 'application/vnd.sathsec-zen.knowledge-import+json' };
export const knowledgeApi = {
  articles: (filters: Record<string, string>) => { const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value)); return apiRequest<{ articles: KnowledgeArticleListItem[]; nextCursor: string | null }>(`/knowledge/articles?${query}`); },
  article: (id: string) => apiRequest<{ article: KnowledgeArticle }>(`/knowledge/articles/${id}`),
  createArticle: (input: object) => apiRequest<{ article: KnowledgeArticle }>('/knowledge/articles', { method: 'POST', body: JSON.stringify(input) }),
  updateArticle: (article: KnowledgeArticle, input: object) => apiRequest<{ article: KnowledgeArticle }>(`/knowledge/articles/${article.id}`, { method: 'PATCH', body: JSON.stringify({ ...input, expectedUpdatedAt: article.updatedAt }) }),
  archiveArticle: (article: KnowledgeArticle, restore = false) => apiRequest<{ article: KnowledgeArticle }>(`/knowledge/articles/${article.id}/${restore ? 'restore' : 'archive'}`, { method: 'POST', body: JSON.stringify({ expectedUpdatedAt: article.updatedAt }) }),
  favorite: (article: KnowledgeArticle) => apiRequest<{ article: KnowledgeArticle }>(`/knowledge/articles/${article.id}/favorite`, { method: 'POST', body: JSON.stringify({ expectedUpdatedAt: article.updatedAt, isFavorite: !article.isFavorite }) }),
  categories: () => apiRequest<{ categories: KnowledgeCategory[] }>('/knowledge/categories'),
  createCategory: (input: object) => apiRequest<{ category: KnowledgeCategory }>('/knowledge/categories', { method: 'POST', body: JSON.stringify(input) }),
  updateCategory: (category: KnowledgeCategory, input: object) => apiRequest<{ category: KnowledgeCategory }>(`/knowledge/categories/${category.id}`, { method: 'PATCH', body: JSON.stringify({ ...input, expectedUpdatedAt: category.updatedAt }) }),
  archiveCategory: (category: KnowledgeCategory, restore = false) => apiRequest(`/knowledge/categories/${category.id}/${restore ? 'restore' : 'archive'}`, { method: 'POST', body: JSON.stringify({ expectedUpdatedAt: category.updatedAt }) }),
  tags: () => apiRequest<{ tags: Array<KnowledgeTag & { _count: { articles: number } }> }>('/knowledge/tags'),
  createTag: (name: string) => apiRequest<{ tag: KnowledgeTag }>('/knowledge/tags', { method: 'POST', body: JSON.stringify({ name }) }),
  revisions: (id: string) => apiRequest<{ revisions: ArticleRevision[] }>(`/knowledge/articles/${id}/revisions`),
  restoreRevision: (article: KnowledgeArticle, revisionId: string) => apiRequest<{ article: KnowledgeArticle }>(`/knowledge/articles/${article.id}/revisions/${revisionId}/restore`, { method: 'POST', body: JSON.stringify({ expectedUpdatedAt: article.updatedAt }) }),
  resolveLink: (article: KnowledgeArticle, link: KnowledgeLink, targetArticleId: string) => apiRequest<{ link: KnowledgeLink }>(`/knowledge/articles/${article.id}/links/${link.id}/resolve`, { method: 'POST', body: JSON.stringify({ expectedUpdatedAt: article.updatedAt, targetArticleId, confirm: true }) }),
  uploadImage: async (article: KnowledgeArticle, file: File) => {
    const response = await privateFetch(`/knowledge/articles/${article.id}/attachments`, { method: 'POST', body: file, headers: { 'Content-Type': file.type, 'X-Knowledge-Updated-At': article.updatedAt, 'X-File-Name': encodeURIComponent(file.name) } });
    return response.json() as Promise<{ attachment: { id: string; url: string; originalName: string; mediaType: string; byteSize: number } }>;
  },
  previewFolder: (files: Array<{ path: string; content: string }>, images: Array<{ path: string; base64: string; mediaType: string }>) => apiRequest<ImportPreview>('/knowledge/import/preview', { method: 'POST', headers: importHeaders, body: JSON.stringify({ files, images }) }),
  commitFolder: (plan: ImportPreview, files: Array<{ path: string; content: string }>, images: Array<{ path: string; base64: string; mediaType: string }>) => apiRequest<{ imported: number; skippedExisting: number }>('/knowledge/import/commit', { method: 'POST', headers: importHeaders, body: JSON.stringify({ files, images, expectedPlanHash: plan.planHash }) }),
  previewZip: async (file: File) => {
    const response = await privateFetch('/knowledge/import/zip/preview', { method: 'POST', body: file, headers: { 'Content-Type': 'application/zip' } });
    return response.json() as Promise<ImportPreview>;
  },
  commitZip: async (file: File, plan: ImportPreview) => {
    const response = await privateFetch('/knowledge/import/zip/commit', { method: 'POST', body: file, headers: { 'Content-Type': 'application/zip', 'X-Knowledge-Import-Plan': plan.planHash } });
    return response.json() as Promise<{ imported: number; skippedExisting: number }>;
  },
  exportZip: async (input: object) => {
    const response = await privateFetch('/knowledge/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
    return response.blob();
  },
};

export function fileBase64(bytes: ArrayBuffer) {
  const view = new Uint8Array(bytes);
  let binary = '';
  for (let offset = 0; offset < view.length; offset += 0x8000) binary += String.fromCharCode(...view.subarray(offset, Math.min(offset + 0x8000, view.length)));
  return btoa(binary);
}
