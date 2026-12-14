import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { KnowledgePage } from './KnowledgePage';

const mocks = vi.hoisted(() => ({ articles: vi.fn(), article: vi.fn(), categories: vi.fn(), tags: vi.fn(), createArticle: vi.fn(), updateArticle: vi.fn() }));
vi.mock('./knowledge-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./knowledge-api')>();
  return { ...actual, knowledgeApi: { ...actual.knowledgeApi, articles: mocks.articles, article: mocks.article, categories: mocks.categories, tags: mocks.tags, createArticle: mocks.createArticle, updateArticle: mocks.updateArticle } };
});

const article = { id: 'article-1', title: 'Colombo notes', summary: null, markdownBody: '## Original', categoryId: null, category: null, isFavorite: false, archivedAt: null, sourcePath: null, sourceMetadata: null, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-13T00:00:00.000Z', tags: [], outgoingLinks: [], incomingLinks: [], attachments: [] };
function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<MemoryRouter><QueryClientProvider client={client}><KnowledgePage /></QueryClientProvider></MemoryRouter>);
}
beforeEach(() => {
  mocks.articles.mockReset().mockResolvedValue({ articles: [{ id: article.id, title: article.title, categoryId: null, category: null, isFavorite: false, archivedAt: null, updatedAt: article.updatedAt }], nextCursor: null });
  mocks.article.mockReset().mockResolvedValue({ article }); mocks.categories.mockReset().mockResolvedValue({ categories: [] }); mocks.tags.mockReset().mockResolvedValue({ tags: [] });
  mocks.createArticle.mockReset(); mocks.updateArticle.mockReset();
});

describe('Knowledge page', () => {
  it('loads one compact list page and edits the selected article with explicit save', async () => {
    const user = userEvent.setup(); mocks.updateArticle.mockResolvedValue({ article: { ...article, markdownBody: '## Updated', updatedAt: '2026-12-14T00:00:00.000Z' } });
    renderPage(); await user.click(await screen.findByRole('button', { name: /Colombo notes/ }));
    const body = await screen.findByLabelText('Markdown body'); await user.clear(body); await user.type(body, '## Updated');
    await user.click(screen.getByRole('button', { name: /Save/ }));
    await waitFor(() => expect(mocks.updateArticle).toHaveBeenCalledWith(article, expect.objectContaining({ markdownBody: '## Updated' })));
  });

  it('creates an article and disables duplicate submission while the request is pending', async () => {
    const user = userEvent.setup(); let resolve!: (value: unknown) => void;
    mocks.createArticle.mockImplementation(() => new Promise((done) => { resolve = done; }));
    renderPage(); await user.click(await screen.findByRole('button', { name: /New article/ }));
    await user.type(screen.getByLabelText('Article title'), 'New note');
    fireEvent.change(screen.getByLabelText('Markdown body'), { target: { value: 'Draft body' } });
    const save = screen.getByRole('button', { name: /Save/ }); fireEvent.click(save); fireEvent.click(save);
    await waitFor(() => expect(mocks.createArticle).toHaveBeenCalledTimes(1));
    resolve({ article: { ...article, id: 'article-2', title: 'New note', markdownBody: 'Draft body' } });
  });

  it('keeps unsaved editor content and reports save errors', async () => {
    const user = userEvent.setup(); mocks.createArticle.mockRejectedValue(new Error('offline'));
    renderPage(); await user.click(await screen.findByRole('button', { name: /New article/ }));
    await user.type(screen.getByLabelText('Article title'), 'Offline note');
    fireEvent.change(screen.getByLabelText('Markdown body'), { target: { value: 'Still here' } });
    await user.click(screen.getByRole('button', { name: /Save/ }));
    expect((await screen.findByRole('alert')).textContent).toContain('Save failed. Your editor content is still here.');
    expect((screen.getByLabelText('Markdown body') as HTMLTextAreaElement).value).toBe('Still here');
  });
});
