import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, Download, FileUp, Heart, Link2, Plus, Save, Search, Upload } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { Button, Input, Select, Textarea } from '../../components/ui/ui';
import { ApiError } from '../../services/api';
import { fileBase64, knowledgeApi, type ImportPreview, type KnowledgeArticle, type KnowledgeArticleListItem, type KnowledgeCategory } from './knowledge-api';
import { MarkdownPreview } from './MarkdownPreview';
import './knowledge.css';

type View = 'articles' | 'favorites' | 'recent' | 'archive' | 'categories' | 'tags' | 'import';
type EditorMode = 'source' | 'preview' | 'split';
type PendingFolder = { files: Array<{ path: string; content: string }>; images: Array<{ path: string; base64: string; mediaType: string }>; plan: ImportPreview };
type PendingZip = { file: File; plan: ImportPreview };
const filtersFor = (view: View, categoryId: string, tag: string, search: string) => ({ q: search, categoryId, tag, favorite: view === 'favorites' ? 'true' : '', archived: view === 'archive' ? 'true' : 'false' });

export function KnowledgePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const client = useQueryClient();
  const [view, setView] = useState<View>('articles');
  const [categoryId, setCategoryId] = useState('');
  const [tag, setTag] = useState('');
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [mode, setMode] = useState<EditorMode>('split');
  const [dirty, setDirty] = useState(false);
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [body, setBody] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [notice, setNotice] = useState('');
  const [pendingFolder, setPendingFolder] = useState<PendingFolder | null>(null);
  const [pendingZip, setPendingZip] = useState<PendingZip | null>(null);
  const [folderBusy, setFolderBusy] = useState(false);
  const [categoryParent, setCategoryParent] = useState('');
  const [linkTargets, setLinkTargets] = useState<Record<string, string>>({});
  const directoryRef = useRef<HTMLInputElement>(null);
  const saveInFlightRef = useRef(false);
  const searchFilters = filtersFor(view, categoryId, tag, deferredSearch);
  const articleQuery = useInfiniteQuery({ queryKey: ['knowledge', 'articles', searchFilters], initialPageParam: '', queryFn: ({ pageParam }) => knowledgeApi.articles({ ...searchFilters, cursor: pageParam }), getNextPageParam: (last) => last.nextCursor ?? undefined });
  const categoriesQuery = useQuery({ queryKey: ['knowledge', 'categories'], queryFn: knowledgeApi.categories });
  const tagsQuery = useQuery({ queryKey: ['knowledge', 'tags'], queryFn: knowledgeApi.tags });
  const selectedQuery = useQuery({ queryKey: ['knowledge', 'article', selectedId], queryFn: () => knowledgeApi.article(selectedId!).then((data) => data.article), enabled: !!selectedId && !isNew });
  const revisionsQuery = useQuery({ queryKey: ['knowledge', 'revisions', selectedId], queryFn: () => knowledgeApi.revisions(selectedId!).then((data) => data.revisions), enabled: !!selectedId && !isNew });
  const selected = selectedQuery.data;
  const articles = articleQuery.data?.pages.flatMap((page) => page.articles) ?? [];
  const categories = categoriesQuery.data?.categories ?? [];
  const tags = tagsQuery.data?.tags ?? [];
  const categoryMap = useMemo(() => new Map(categories.map((item) => [item.id, item])), [categories]);
  const titleForView = view === 'favorites' ? 'Favorites' : view === 'recent' ? 'Recently updated' : view === 'archive' ? 'Archive' : view === 'categories' ? 'Categories' : view === 'tags' ? 'Tags' : view === 'import' ? 'Import and export' : 'All articles';

  function setField(setter: (value: string) => void, value: string) { setter(value); setDirty(true); }
  function syncEditor(article: KnowledgeArticle) {
    setTitle(article.title); setSummary(article.summary ?? ''); setBody(article.markdownBody); setSelectedCategory(article.categoryId ?? '');
    setTagsText(article.tags.map(({ tag: item }) => item.name).join(', ')); setDirty(false); setIsNew(false);
  }
  useEffect(() => { if (selected) syncEditor(selected); }, [selected?.id, selected?.updatedAt]);
  useEffect(() => {
    const target = searchParams.get('resolve');
    if (!target) return;
    setSearch(target); setView('articles');
    setNotice(`Search for “${target}” and choose the intended article. Ambiguous links are never resolved automatically.`);
    setSearchParams({}, { replace: true });
  }, [searchParams, setSearchParams]);
  useEffect(() => {
    const articleId = searchParams.get('article');
    if (articleId && /^[0-9a-f-]{36}$/i.test(articleId)) setSelectedId(articleId);
  }, [searchParams]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  function chooseArticle(article: KnowledgeArticleListItem) {
    if (dirty && !window.confirm('Discard unsaved Knowledge changes?')) return;
    setDirty(false); setIsNew(false); setSelectedId(article.id); setNotice('');
  }
  function chooseArticleId(id: string) {
    if (dirty && !window.confirm('Discard unsaved Knowledge changes?')) return;
    setDirty(false); setIsNew(false); setSelectedId(id); setNotice('');
  }
  const saveMutation = useMutation({ mutationFn: async () => {
    const tagsInput = tagsText.split(',').map((item) => item.trim()).filter(Boolean);
    if (isNew) return knowledgeApi.createArticle({ title, summary: summary || null, markdownBody: body, categoryId: selectedCategory || null, tags: tagsInput }).then((result) => result.article);
    if (!selected) throw new Error('Choose an article first.');
    return knowledgeApi.updateArticle(selected, { title, summary: summary || null, markdownBody: body, categoryId: selectedCategory || null, tags: tagsInput }).then((result) => result.article);
  }, onSuccess: async (article) => { setSelectedId(article.id); syncEditor(article); setNotice('Article saved.'); await client.invalidateQueries({ queryKey: ['knowledge'] }); } });
  function submitSave() {
    if (saveInFlightRef.current) return;
    saveInFlightRef.current = true;
    saveMutation.mutate(undefined, { onSettled: () => { saveInFlightRef.current = false; } });
  }
  const favoriteMutation = useMutation({ mutationFn: knowledgeApi.favorite, onSuccess: async () => { await client.invalidateQueries({ queryKey: ['knowledge'] }); } });
  const archiveMutation = useMutation({ mutationFn: (article: KnowledgeArticle) => knowledgeApi.archiveArticle(article, !article.archivedAt), onSuccess: async (result) => { const article = result.article; setSelectedId(article.id); syncEditor(article); await client.invalidateQueries({ queryKey: ['knowledge'] }); setNotice(article.archivedAt ? 'Article archived.' : 'Article restored.'); } });
  const categoryMutation = useMutation({ mutationFn: (name: string) => knowledgeApi.createCategory({ name, parentId: categoryId || null }), onSuccess: async () => { await client.invalidateQueries({ queryKey: ['knowledge', 'categories'] }); } });
  const categoryEditMutation = useMutation({ mutationFn: ({ category, name, parentId }: { category: KnowledgeCategory; name?: string; parentId?: string | null }) => knowledgeApi.updateCategory(category, { ...(name !== undefined ? { name } : {}), ...(parentId !== undefined ? { parentId } : {}) }), onSuccess: async () => { await client.invalidateQueries({ queryKey: ['knowledge', 'categories'] }); setNotice('Category updated.'); } });
  const categoryArchiveMutation = useMutation({ mutationFn: (category: KnowledgeCategory) => knowledgeApi.archiveCategory(category, !!category.archivedAt), onSuccess: async () => { await client.invalidateQueries({ queryKey: ['knowledge', 'categories'] }); setNotice('Category updated.'); } });
  const linkMutation = useMutation({ mutationFn: ({ link, targetId }: { link: KnowledgeArticle['outgoingLinks'][number]; targetId: string }) => selected ? knowledgeApi.resolveLink(selected, link, targetId) : Promise.reject(new Error('Choose an article.')), onSuccess: async () => { await client.invalidateQueries({ queryKey: ['knowledge', 'article', selectedId] }); setNotice('Internal link resolved.'); } });
  const restoreRevisionMutation = useMutation({ mutationFn: (revisionId: string) => selected ? knowledgeApi.restoreRevision(selected, revisionId) : Promise.reject(new Error('Choose an article.')), onSuccess: async ({ article }) => { syncEditor(article); await client.invalidateQueries({ queryKey: ['knowledge'] }); setNotice('A new revision was created from the selected version.'); } });

  async function uploadImage(file: File) {
    if (!selected || isNew) { setNotice('Save the article before attaching an image.'); return; }
    try {
      const result = await knowledgeApi.uploadImage(selected, file);
      setBody((current) => `${current}${current.endsWith('\n') || !current ? '' : '\n'}\n![${result.attachment.originalName}](${result.attachment.url})\n`);
      setDirty(true); setNotice('Image uploaded. Save the article to add its reference.');
      await client.invalidateQueries({ queryKey: ['knowledge', 'article', selected.id] });
    } catch (error) { setNotice(error instanceof ApiError && error.status === 409 ? 'The article changed. Reload before uploading again.' : 'Image upload failed. Check the image type and storage limit.'); }
  }

  async function readFolder(fileList: FileList | null) {
    if (!fileList?.length) return;
    setFolderBusy(true); setNotice('Preparing import preview…');
    try {
      const markdownFiles: Array<{ path: string; content: string }> = [];
      const images: Array<{ path: string; base64: string; mediaType: string }> = [];
      let total = 0;
      for (const file of Array.from(fileList)) {
        const path = file.webkitRelativePath || file.name;
        if (path.split('/').some((part) => part === '.obsidian' || part === '.git' || part.startsWith('.'))) continue;
        total += file.size;
        if (total > 20_000_000) throw new Error('The selected vault exceeds the 20 MB import limit.');
        if (/\.md$/i.test(file.name)) markdownFiles.push({ path, content: await file.text() });
        else if (/\.(png|jpe?g|webp)$/i.test(file.name) && ['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) images.push({ path, base64: fileBase64(await file.arrayBuffer()), mediaType: file.type });
      }
      if (!markdownFiles.length) throw new Error('No supported Markdown articles were found.');
      const plan = await knowledgeApi.previewFolder(markdownFiles, images);
      setPendingFolder({ files: markdownFiles, images, plan }); setPendingZip(null); setNotice('Import preview ready. No content has been imported.');
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Import preview failed.'); }
    finally { setFolderBusy(false); if (directoryRef.current) directoryRef.current.value = ''; }
  }
  async function previewZip(file?: File) {
    if (!file) return;
    setFolderBusy(true); setNotice('Preparing ZIP import preview…');
    try { const plan = await knowledgeApi.previewZip(file); setPendingZip({ file, plan }); setPendingFolder(null); setNotice('Import preview ready. No content has been imported.'); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'ZIP preview failed.'); }
    finally { setFolderBusy(false); }
  }
  async function commitImport() {
    if (!window.confirm('Import the previewed articles and supported images? Existing matching paths will be skipped.')) return;
    setFolderBusy(true);
    try {
      const result = pendingFolder ? await knowledgeApi.commitFolder(pendingFolder.plan, pendingFolder.files, pendingFolder.images) : pendingZip ? await knowledgeApi.commitZip(pendingZip.file, pendingZip.plan) : null;
      if (!result) return;
      setPendingFolder(null); setPendingZip(null); setNotice(`Imported ${result.imported} articles; skipped ${result.skippedExisting} existing paths.`);
      await client.invalidateQueries({ queryKey: ['knowledge'] });
    } catch (error) { setNotice(error instanceof ApiError && error.status === 409 ? 'The preview is stale. Prepare a new import preview.' : 'Import failed. No partial success was reported; prepare a new preview and retry.'); }
    finally { setFolderBusy(false); }
  }
  async function exportLibrary(includeArchived = false, articleIds?: string[]) {
    try {
      const blob = await knowledgeApi.exportZip({ ...(articleIds ? { articleIds } : categoryId ? { categoryId } : {}), ...(includeArchived ? { includeArchived: 'true' } : {}) });
      const url = URL.createObjectURL(blob); const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'knowledge-export.zip'; anchor.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000); setNotice('Portable Markdown export downloaded.');
    } catch { setNotice('Export failed. Check attachment storage and try again.'); }
  }

  const allLoading = articleQuery.isPending || categoriesQuery.isPending;
  const error = articleQuery.error || categoriesQuery.error;
  const articleCount = articles.length;
  return <section className="knowledge-page" aria-labelledby="knowledge-title">
    <header className="knowledge-header"><div><span className="knowledge-eyebrow">Personal library</span><h1 id="knowledge-title">Knowledge Base</h1><p>Markdown notes, organized and linked.</p></div><div className="knowledge-header__actions"><Button type="button" variant="secondary" onClick={() => setView('import')}><FileUp size={16} /> Import / export</Button><Button type="button" onClick={() => { if (dirty && !window.confirm('Discard unsaved Knowledge changes?')) return; setDirty(false); setIsNew(true); setSelectedId(null); setTitle(''); setSummary(''); setBody(''); setSelectedCategory(categoryId); setTagsText(''); setDirty(false); }}><Plus size={16} /> New article</Button></div></header>
    <div className="knowledge-layout">
      <aside className="knowledge-sidebar" aria-label="Knowledge navigation">
        <nav className="knowledge-nav">
          {([['articles', 'All articles'], ['favorites', 'Favorites'], ['recent', 'Recently updated'], ['archive', 'Archive'], ['categories', 'Categories'], ['tags', 'Tags'], ['import', 'Import / export']] as const).map(([key, label]) => <button key={key} type="button" className={view === key ? 'is-selected' : ''} onClick={() => { setView(key); if (key === 'archive') setCategoryId(''); }}><span>{label}</span>{key === 'articles' && <small>{articleCount}</small>}</button>)}
        </nav>
        <h2>Categories</h2>
        <div className="knowledge-category-tree"><button type="button" className={!categoryId ? 'is-selected' : ''} onClick={() => { setCategoryId(''); setView('articles'); }}>Uncategorized / all</button>{categories.filter((item) => !item.parentId && !item.archivedAt).map((item) => <CategoryBranch key={item.id} category={item} categories={categories.filter((child) => !child.archivedAt)} selected={categoryId} onSelect={(id) => { setCategoryId(id); setView('articles'); }} />)}</div>
        {categories.some((item) => item.archivedAt) && <details className="knowledge-archived-categories"><summary>Archived categories</summary>{categories.filter((item) => item.archivedAt).map((item) => <div key={item.id}><span>{item.name}</span><button type="button" onClick={() => categoryArchiveMutation.mutate(item)}>Restore</button></div>)}</details>}
        {categoryId && categoryMap.get(categoryId) && <div className="knowledge-category-manage"><strong>Selected category</strong><button type="button" onClick={() => { const selectedCategory = categoryMap.get(categoryId)!; const name = window.prompt('Rename category', selectedCategory.name)?.trim(); if (name && name !== selectedCategory.name) categoryEditMutation.mutate({ category: selectedCategory, name }); }}>Rename</button><label>Move under<select aria-label="Move category under" value={categoryParent} onChange={(event) => setCategoryParent(event.target.value)}><option value="">Top level</option>{categories.filter((item) => !item.archivedAt && item.id !== categoryId).map((item) => <option key={item.id} value={item.id}>{categoryPath(item, categoryMap)}</option>)}</select></label><button type="button" onClick={() => categoryEditMutation.mutate({ category: categoryMap.get(categoryId)!, parentId: categoryParent || null })}>Move</button><button type="button" onClick={() => { if (window.confirm('Archive this category? Articles remain available and are not deleted.')) categoryArchiveMutation.mutate(categoryMap.get(categoryId)!); }}>Archive</button></div>}
        <form className="knowledge-category-create" onSubmit={(event) => { event.preventDefault(); const data = new FormData(event.currentTarget); const name = String(data.get('name') ?? '').trim(); if (name) categoryMutation.mutate(name); event.currentTarget.reset(); }}><label htmlFor="knowledge-new-category">Add category</label><div><Input id="knowledge-new-category" label="Category name" name="name" maxLength={120} placeholder={categoryId ? 'Subcategory name' : 'Category name'} required /><Button type="submit" variant="secondary" disabled={categoryMutation.isPending} aria-label="Add category"><Plus size={16} /></Button></div></form>
        {(categoryMutation.isError || categoryEditMutation.isError || categoryArchiveMutation.isError) && <p className="knowledge-state knowledge-state--error" role="alert">Category change failed. Check the hierarchy and reload before retrying.</p>}
      </aside>
      <div className="knowledge-list" aria-label={titleForView}>
        <div className="knowledge-list__heading"><h2>{titleForView}</h2><span>{articleQuery.isFetching ? 'Loading…' : `${articleCount} shown`}</span></div>
        <label className="knowledge-search"><Search size={16} aria-hidden="true" /><span className="sr-only">Search articles</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search title, text, tags…" /></label>
        <Select label="Filter by tag" value={tag} onChange={(event) => setTag(event.target.value)}><option value="">All tags</option>{tags.map((item) => <option key={item.id} value={item.name}>{item.name}</option>)}</Select>
        {allLoading ? <p className="knowledge-state" role="status">Loading Knowledge Base…</p> : error ? <p className="knowledge-state knowledge-state--error" role="alert">Could not load articles. Retry in a moment.</p> : articles.length === 0 ? <p className="knowledge-state">No articles here yet.</p> : <ul>{articles.map((article) => <li key={article.id}><button type="button" className={selectedId === article.id ? 'is-selected' : ''} onClick={() => chooseArticle(article)}><span className="knowledge-list__title">{article.title}</span><small>{article.category?.name ?? 'Uncategorized'} · {new Date(article.updatedAt).toLocaleDateString('en-GB', { timeZone: 'Asia/Colombo' })}</small>{article.isFavorite && <Heart size={14} fill="currentColor" aria-label="Favorite" />}</button></li>)}</ul>}
        {articleQuery.hasNextPage && <Button type="button" variant="secondary" onClick={() => void articleQuery.fetchNextPage()} disabled={articleQuery.isFetchingNextPage}>{articleQuery.isFetchingNextPage ? 'Loading…' : 'Load more articles'}</Button>}
      </div>
      <main className="knowledge-editor" aria-label="Article editor">
        {view === 'import' ? <ImportPanel pending={pendingFolder?.plan ?? pendingZip?.plan ?? null} busy={folderBusy} directoryRef={directoryRef} onFolder={(files) => void readFolder(files)} onZip={(file) => void previewZip(file)} onCommit={() => void commitImport()} onExport={() => void exportLibrary()} onExportArchived={() => void exportLibrary(true)} notice={notice} /> : !isNew && !selected ? <div className="knowledge-state">Choose an article or create a new one.</div> : <>
          <div className="knowledge-editor__toolbar"><div className="knowledge-editor__modes" role="group" aria-label="Markdown view"><button type="button" aria-pressed={mode === 'source'} onClick={() => setMode('source')}>Source</button><button type="button" aria-pressed={mode === 'preview'} onClick={() => setMode('preview')}>Preview</button><button type="button" aria-pressed={mode === 'split'} onClick={() => setMode('split')}>Split</button></div><Button type="button" onClick={submitSave} disabled={saveMutation.isPending || !dirty}><Save size={16} /> Save</Button></div>
          <div className="knowledge-editor__fields"><Input label="Article title" value={title} onChange={(event) => setField(setTitle, event.target.value)} maxLength={240} placeholder="Article title" /><Textarea label="Summary" value={summary} onChange={(event) => setField(setSummary, event.target.value)} maxLength={1000} rows={2} placeholder="Optional summary" /><div className="knowledge-editor__metadata"><Select label="Category" value={selectedCategory} onChange={(event) => { setSelectedCategory(event.target.value); setDirty(true); }}><option value="">Uncategorized</option>{categories.filter((item) => !item.archivedAt || item.id === selected?.categoryId).map((item) => <option key={item.id} value={item.id}>{categoryPath(item, categoryMap)}{item.archivedAt ? ' (archived)' : ''}</option>)}</Select><Input label="Tags, separated by commas" value={tagsText} onChange={(event) => setField(setTagsText, event.target.value)} placeholder="Tags, comma separated" /></div></div>
          <div className={`knowledge-editor__content knowledge-editor__content--${mode}`}>
            {mode !== 'preview' && <div className="knowledge-editor__source"><label htmlFor="knowledge-markdown">Markdown</label><Textarea id="knowledge-markdown" label="Markdown body" value={body} onChange={(event) => setField(setBody, event.target.value)} maxLength={500000} rows={24} spellCheck={false} placeholder="# Start writing…" /></div>}
            {mode !== 'source' && <div className="knowledge-editor__preview"><h2>Live preview</h2><MarkdownPreview markdown={body} /></div>}
          </div>
          {selected && <div className="knowledge-editor__actions"><label className="knowledge-attach"><Upload size={15} /> Attach image<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => { const file = event.target.files?.[0]; if (file) void uploadImage(file); event.currentTarget.value = ''; }} /></label><Button variant="secondary" type="button" onClick={() => favoriteMutation.mutate(selected)} disabled={favoriteMutation.isPending || dirty}><Heart size={15} fill={selected.isFavorite ? 'currentColor' : 'none'} /> {selected.isFavorite ? 'Unfavorite' : 'Favorite'}</Button><Button variant="secondary" type="button" onClick={() => { if (window.confirm(selected.archivedAt ? 'Restore this article?' : 'Archive this article?')) archiveMutation.mutate(selected); }} disabled={archiveMutation.isPending || dirty}><Archive size={15} /> {selected.archivedAt ? 'Restore' : 'Archive'}</Button><Button variant="secondary" type="button" onClick={() => void exportLibrary(!!selected.archivedAt, [selected.id])}><Download size={15} /> Export article</Button></div>}
          {selected?.attachments.length ? <div className="knowledge-attachments"><h2>Images</h2>{selected.attachments.map((item) => <a key={item.id} href={`/api/v1/knowledge/attachments/${item.id}`} target="_blank" rel="noreferrer">{item.originalName}</a>)}</div> : null}
          {selected?.outgoingLinks.length || selected?.incomingLinks.length ? <div className="knowledge-links"><h2><Link2 size={16} /> Links and backlinks</h2>{selected.outgoingLinks.map((link) => <p key={link.id}>Links to: {link.target ? <button type="button" onClick={() => chooseArticleId(link.target!.id)}>{link.target.title}{link.target.archivedAt ? ' (archived)' : ''}</button> : <span>{link.displayText || link.targetTitle} · unresolved <select aria-label={`Resolve ${link.targetTitle}`} value={linkTargets[link.id] ?? ''} onChange={(event) => setLinkTargets((current) => ({ ...current, [link.id]: event.target.value }))}><option value="">Choose matching article</option>{articles.filter((item) => item.id !== selected.id).map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select><button type="button" disabled={!linkTargets[link.id] || linkMutation.isPending} onClick={() => linkMutation.mutate({ link, targetId: linkTargets[link.id]! })}>Resolve</button></span>}</p>)}{linkMutation.isError && <p role="alert">Link could not be resolved. The original source link is unchanged.</p>}{selected.incomingLinks.map((link) => <p key={link.id}>Backlink: <button type="button" onClick={() => link.source && chooseArticleId(link.source.id)}>{link.source?.title}</button></p>)}</div> : null}
          {selected && <details className="knowledge-revisions"><summary>Revision history</summary>{(revisionsQuery.data ?? []).map((revision) => <div key={revision.id}><span>#{revision.revision} · {new Date(revision.createdAt).toLocaleString('en-GB', { timeZone: 'Asia/Colombo' })}{revision.changeNote ? ` · ${revision.changeNote}` : ''}</span><Button variant="secondary" type="button" onClick={() => { if (window.confirm(`Restore revision ${revision.revision} as a new version?`)) restoreRevisionMutation.mutate(revision.id); }}>Restore as new</Button></div>)}</details>}
          {notice && <p className="knowledge-notice" role="status">{notice}</p>}{saveMutation.isError && <p className="knowledge-notice knowledge-notice--error" role="alert">{saveMutation.error instanceof ApiError && saveMutation.error.status === 409 ? 'A newer revision exists. Reload the article before saving.' : 'Save failed. Your editor content is still here.'}</p>}
        </>}
      </main>
    </div>
  </section>;
}

function categoryPath(category: KnowledgeCategory, categories: Map<string, KnowledgeCategory>) {
  const names = [category.name]; let parentId = category.parentId; let count = 0;
  while (parentId && count++ < 8) { const parent = categories.get(parentId); if (!parent) break; names.unshift(parent.name); parentId = parent.parentId; }
  return names.join(' / ');
}
function CategoryBranch({ category, categories, selected, onSelect }: { category: KnowledgeCategory; categories: KnowledgeCategory[]; selected: string; onSelect: (id: string) => void }) {
  return <div className="knowledge-category-branch"><button type="button" className={selected === category.id ? 'is-selected' : ''} onClick={() => onSelect(category.id)}>{category.name}<small>{category._count.articles}</small></button>{categories.filter((item) => item.parentId === category.id).map((child) => <CategoryBranch key={child.id} category={child} categories={categories} selected={selected} onSelect={onSelect} />)}</div>;
}
function ImportPanel({ pending, busy, directoryRef, onFolder, onZip, onCommit, onExport, onExportArchived, notice }: { pending: ImportPreview | null; busy: boolean; directoryRef: React.RefObject<HTMLInputElement | null>; onFolder: (files: FileList | null) => void; onZip: (file?: File) => void; onCommit: () => void; onExport: () => void; onExportArchived: () => void; notice: string }) {
  useEffect(() => { directoryRef.current?.setAttribute('webkitdirectory', ''); directoryRef.current?.setAttribute('directory', ''); }, [directoryRef]);
  return <section className="knowledge-import"><h2>Obsidian import and Markdown export</h2><p>Preview selected content before importing. Existing original paths are skipped; no article is overwritten.</p><div className="knowledge-import__buttons"><label className="knowledge-attach"><FileUp size={16} /> Choose vault folder<input ref={directoryRef} type="file" multiple onChange={(event) => onFolder(event.target.files)} /></label><label className="knowledge-attach"><FileUp size={16} /> Choose ZIP<input type="file" accept=".zip,application/zip" onChange={(event) => onZip(event.target.files?.[0])} /></label><Button type="button" variant="secondary" onClick={onExport}><Download size={16} /> Export library</Button><Button type="button" variant="secondary" onClick={onExportArchived}><Download size={16} /> Include archived</Button></div>{busy && <p role="status">Preparing…</p>}{pending && <div className="knowledge-import__preview"><h3>Import preview</h3><p>{pending.createCount} new articles · {pending.duplicates.length} duplicate paths skipped · {pending.categories.length} categories · {pending.tags.length} tags · {pending.images.filter((image) => image.referenced).length} referenced images · {pending.unsupported} unsupported files</p><details><summary>Categories, tags and supported images</summary><h4>Categories</h4><ul>{pending.categories.map((item) => <li key={item}>{item}</li>)}</ul><h4>Tags</h4><ul>{pending.tags.map((item) => <li key={item}>{item}</li>)}</ul><h4>Images</h4><ul>{pending.images.map((item) => <li key={item.path}>{item.path} · {item.referenced ? 'referenced' : 'unreferenced'} · {(item.byteSize / 1024).toFixed(0)} KB</li>)}</ul></details><p>{pending.unresolvedLinks.length} unresolved links · {pending.ambiguousLinks.length} ambiguous links · {pending.images.filter((image) => !image.referenced).length} unreferenced images. Expanded estimate: {(pending.estimatedBytes / 1024 / 1024).toFixed(1)} MB.</p>{(pending.unresolvedLinks.length > 0 || pending.ambiguousLinks.length > 0) && <details><summary>Link review</summary><ul>{[...pending.unresolvedLinks.map((item) => ({ ...item, state: 'Unresolved' })), ...pending.ambiguousLinks.map((item) => ({ ...item, state: 'Ambiguous' }))].slice(0, 100).map((item, index) => <li key={`${item.sourcePath}-${item.targetTitle}-${index}`}>{item.state}: {item.sourcePath} → {item.displayText || item.targetTitle}</li>)}</ul></details>}{pending.duplicates.length > 0 && <details><summary>Duplicate candidates</summary><ul>{pending.duplicates.slice(0, 100).map((item) => <li key={item.path}>{item.path} — {item.title}</li>)}</ul></details>}<Button type="button" onClick={onCommit} disabled={busy || pending.createCount === 0}><Upload size={16} /> Confirm import</Button></div>}{notice && <p role="status">{notice}</p>}</section>;
}
