# M14 Knowledge Base

**Status:** M14.5 production release complete; owner-reported authenticated browser acceptance passed. M14.4 integration verification used disposable PostgreSQL databases and synthetic fixtures/vaults. Production migration, private storage provisioning and deployment are recorded below.

## Product scope

A private, single-owner Markdown library at `/knowledge` with categories and subcategories, tags, favorites, recently updated and archived views, explicit save, Markdown source/live preview/split mode, search, revisions, internal links/backlinks, private images, Obsidian import preview/commit, and portable Markdown ZIP export. Knowledge graph remains deferred. M10–M13 remain deferred; M15–M18 keep their roadmap scope. Meal Tracker remains excluded.

## Data model and migration

One additive migration, `20261216100000_knowledge_base`, prepares seven owner-scoped models:

- `KnowledgeCategory`: bounded hierarchy, ordering, archive state and concurrency timestamp.
- `KnowledgeArticle`: Markdown source, title/summary, category, favorite/archive state, import path/metadata and timestamps.
- `KnowledgeTag` and `KnowledgeArticleTag`: owner-normalized tag names and article assignment.
- `KnowledgeArticleLink`: stable same-owner article relationships with unresolved title, display alias and source offset.
- `KnowledgeArticleRevision`: numbered snapshots of title, summary, Markdown, category name and tags, with optional reason.
- `KnowledgeAttachment`: private file metadata, generated storage key, image type, digest and byte size.

The migration is additive, explicitly transactional, uses a five-second lock timeout and five-minute statement timeout, and contains no seeds, backfill, personal records or destructive operation. Composite account foreign keys protect relationships. A category trigger serializes hierarchy changes on the owner row, limits depth to eight and rejects cycles. An article-revision trigger rejects UPDATE and DELETE; runtime access is SELECT/INSERT only. The runtime role receives no schema-management or migration-metadata rights. Article, attachment, tag and link deletion routes are intentionally absent; revision and attachment FKs restrict article deletion. Search uses PostgreSQL's built-in `simple` tsvector GIN index plus parameterized literal substring matching for English and Sinhala text; no extension is required. M14.4 verified actual constraints, category-cycle trigger, revision protection, runtime grants, migration transactions and API behavior in isolated PostgreSQL 16.

Migration SQL SHA-256: `a20467841a2250e1e1946189ee443bfa79bc58623ab40c26593f138ffbbfbe43`. The authoritative complete SQL is [migration.sql](../backend/prisma/migrations/20261216100000_knowledge_base/migration.sql).

## API and UI

Protected routes under `/api/v1/knowledge` cover:

- `GET/POST /articles`, `GET/PATCH /articles/:id`
- `POST /articles/:id/favorite|archive|restore`
- `GET /articles/:id/revisions`, `POST /articles/:id/revisions/:revisionId/restore`
- `GET /articles/:id/links`, `POST /articles/:id/links/:linkId/resolve`
- `GET/POST /categories`, `PATCH /categories/:id`, `POST /categories/:id/archive|restore`
- `GET/POST /tags`
- `POST /articles/:id/attachments`, `GET /attachments/:id`
- `POST /import/preview`, `/import/commit`, `/import/zip/preview`, `/import/zip/commit`, and `/export`

The lazy-loaded `/knowledge` page uses the existing shell, responsive dark styling, lavender accent and separate CSS. It offers article browsing, search, tag/category filtering, editing modes, revision restore-as-new, favorites, archive/restore, category create/rename/move/archive/restore, link resolution, image attachment, import preview/confirmation and ZIP export. Category archive is rejected while active child categories remain. Search results are paginated with a deterministic cursor; exports include a selected category subtree.

## Markdown and link safety

Pinned, owner-approved MIT packages: `react-markdown@10.1.0`, `remark-gfm@4.0.1`, `rehype-sanitize@6.0.0`, and `fflate@0.8.4`. Raw HTML is skipped and sanitized; URL rendering allows HTTPS, local Knowledge/article links, same-origin private attachment URLs and ordinary relative links, and rejects executable schemes. Remote images are replaced by a placeholder and never fetched automatically. External reference URLs are only rendered; the server does not fetch them. Fenced/inline code remains inert. Wiki links with aliases are parsed outside code blocks; unique title matches become same-owner links, ambiguous/unresolved text is retained, and manual resolution is explicit. Imported relative Markdown links resolve by stable original path when unique. Backlinks are indexed through target IDs.

## Attachments and storage

Only JPEG, PNG and WebP signatures are accepted; SVG, HTML, documents and arbitrary files are rejected. Default per-image maximum is 5 MiB; account storage quota defaults to 1 GB. `KNOWLEDGE_STORAGE_DIR` defaults to `/var/lib/sathsec-zen/knowledge`; the process requires a private non-symlink directory (mode 0700 or stricter). Files use random UUID names, exclusive creation and mode 0600, are served only after owner-scoped metadata lookup, and use `nosniff`/private no-store responses. Uploads and imports compensate by deleting newly written files if the database transaction fails. A process/host crash between file write and metadata commit can still leave an orphan; deployment operations need a bounded reconciliation procedure. Attachments are retained when unreferenced by current Markdown so prior revisions remain usable. Production storage provisioning and backup inclusion are not performed here; deployment backup/restore must include this private directory consistently with the database.

## Import and export

The owner selects a folder through the browser or uploads a ZIP. Preview reports article count, category/tag counts, duplicate paths, supported/referenced images, unsupported files and unresolved/ambiguous links. Commit requires explicit confirmation and a hash of the previewed input. Existing `sourcePath` matches are skipped; imported records are never silently overwritten. A second pass resolves relative paths after article IDs exist. `.obsidian`, `.git`, and hidden entries are ignored; absolute/traversal paths and symbolic links are rejected. No imported file is executed and YAML/frontmatter text is preserved; only simple inline `tags: [...]` metadata is interpreted. Unsupported Obsidian syntax remains in Markdown source.

Limits: ZIP 25 MiB, expanded data 20 MiB, 500 files, Markdown file 500 KiB, image 5 MiB, and total import JSON 20 MB. Portable export writes Markdown/frontmatter and associated images with safe paths and deterministic collision suffixes. It is not claimed to provide perfect Obsidian round-trip compatibility. Export is bounded to 20 MiB expanded content.

## Revisions and concurrency

Article create establishes revision 1. Meaningful title, summary, body, category or tag saves append a snapshot in the same transaction as the article update; unchanged saves and favorite-only changes do not create revisions. Restore copies a prior snapshot into the current article and appends a new revision. `updatedAt` preconditions reject stale saves. Article and related link/tag writes serialize using the owner-row lock. Database trigger permissions protect revision immutability; application transactions keep snapshots and current state synchronized. These guarantees have database-free coverage only so far.

## M14.4 verification (2026-12-14)

- The approved eighth migration checksum remains `a20467841a2250e1e1946189ee443bfa79bc58623ab40c26593f138ffbbfbe43`. The full eight-migration chain and seven-to-eight upgrade passed in disposable PostgreSQL 16. The upgrade fixture preserved its synthetic account and Training exercise and created no Knowledge article. No personal data or backfill was used.
- A test-only fault injected before COMMIT caused PostgreSQL schema, trigger and grants to roll back. Prisma recorded a failed attempt, blocked retry with P3009, reported failure, and replayed the exact approved migration successfully after the isolated `migrate resolve --rolled-back` procedure and schema verification. The final disposable database had eight successful migrations and no unresolved failure.
- A separately verified `ACCESS EXCLUSIVE` lock on `accounts` made the exact migration fail after 7.224 seconds including runner overhead. The five-second transaction lock timeout applied; Prisma's surfaced error was the aborted-transaction wrapper rather than the underlying SQLSTATE. No partial schema or grants remained.
- The real Knowledge API integration suite passed 11/11 tests. Coverage included article create/edit/revisions/restoration and stale saves; categories and cycles; ambiguous/internal links and backlinks; PostgreSQL runtime permissions and ownership; valid and malformed PNG/JPEG/WebP content; private storage and retrieval; quota races; cleanup after filesystem and database failures; Unicode ZIP preview/commit/repeat-skip/export; and Origin, pagination and no-store behavior. Revision protection rejected runtime UPDATE/DELETE; the runtime role could not create tables or alter the protection trigger. These are isolated results, not production tests.
- Markdown checks cover unsafe HTML and URL handling, inert code blocks, GFM tables/lists, internal links, and suppression of remote image loads. Import/export checks used synthetic Markdown/ZIP content, Unicode paths, duplicate imports and traversal rejection. No Obsidian plug-ins or imported code execute.
- Attachment checks validated image structure and content (PNG chunk CRCs and bounded decompression, JPEG markers, and WebP container/chunk structure), generated private paths, owner-scoped retrieval and quota accounting. Rejected uploads and injected filesystem/database failures cleaned up files. A process/host crash between file write and metadata commit can still leave an orphan; production needs private persistent storage, capacity monitoring, and an orphan reconciliation procedure. Database backups must be coordinated with this directory; neither production provisioning nor restore has been tested.
- The immutable deployed M9 image (`62e463ace305813d50983e9f2f0f4c18c9166c476453e2d0ea4869459e843dcd`) passed isolated liveness/readiness, synthetic-cookie authentication, representative Task/Timetable/Water/Training reads, no-store and Origin rejection checks. Knowledge row counts were unchanged. This establishes bounded route compatibility only; M9 has no Knowledge routes, and rollback after Knowledge writes must remain maintenance-first with attachment storage preserved.
- Final database-free regression: backend 105 passed, frontend 72 passed, operations 37 passed (214 total, zero failed/skipped). The separate PostgreSQL Knowledge integration suite passed 11/11; migration and M9 compatibility checks are separate scenario checks and are not added to that count. Matching Prisma Client generation, backend/frontend TypeScript, ESLint, Prisma validation and isolated backend/frontend builds passed. Shell/Node syntax checks, user systemd unit verification, `git diff --check`, and full/production dependency audits passed (zero advisories). A compact scanline representation fixed an extreme PNG-dimension memory-amplification edge case; the real PostgreSQL-backed image tests passed again after that change.
- Production preservation checks confirmed the M9 API container/image, PostgreSQL container/image, private network, persistent volume, loopback API binding, no published database port, enabled/active services and frontend index checksum `ef758ad4d12391b9419cb0944096bf9f99312ef8f4bb20b96cf14be19b67de01` unchanged. The production database was not contacted.

Remaining limits: production migration locking at production scale, full backup restoration, host reboot recovery, database-failure recovery, and production storage provisioning are unverified. The isolated API suite does not prove every possible PostgreSQL failure mode or crash-recovery case. Production use requires the eighth migration to be separately approved and executed, private persistent attachment storage, and a coordinated database-plus-files backup/restore procedure.

## M14.5 production release (2026-12-14)

The approved eighth migration `20261216100000_knowledge_base` was applied with checksum `a20467841a2250e1e1946189ee443bfa79bc58623ab40c26593f138ffbbfbe43`; all eight migrations are successful with no pending or unresolved failures. The Knowledge tables remain empty: this release created no articles, categories, tags, attachments or revisions. Runtime privileges and the enabled category-cycle and revision-immutability triggers were checked after migration.

The dedicated persistent Podman volume is `sathsec-zen-knowledge-data`, mounted at `/var/lib/sathsec-zen/knowledge`, private mode `0700`, runtime owner `1000:70`. It was empty at release. Per-image upload limit is 5 MiB and per-account quota is 1 GB. Backups must pair the PostgreSQL custom-format dump and Knowledge volume archive from the same API maintenance window; see [DEPLOYMENT.md](DEPLOYMENT.md) for the M14.5 backup paths, checksums and paired restore requirements. The archive and checksum checks passed, but no full restore was performed. Orphan reconciliation must be non-destructive by default; retain unreferenced files because prior revisions may reference them.

The M14 API image is `009ab3de04e333554ba2bd1fd3b44224581cbe2fbdd1511bc897668190afc3ed` (container `16181cb19fde8c8de8f679dfef845eb4aa59f559321173e14786034f60ca9321`). The local production frontend index SHA-256 is `f9f48646e5023d3655968b0473fe1563a6231a81a4055a9532964ac87b014c8b`; Knowledge JavaScript/CSS were served publicly with matching bytes and content types. The owner reported authenticated browser acceptance passed; individual scenarios were not enumerated.

The final source regression passed: backend 108, frontend 72, operations 38 (218 total, zero failed/skipped); the separate isolated Knowledge PostgreSQL suite passed 11/11. Matching Prisma Client generation, TypeScript, ESLint, Prisma validation, isolated builds, shell/Node syntax, systemd verification, audits (zero advisories) and `git diff --check` passed. Production API/PostgreSQL preservation was verified; PostgreSQL container/image, network and database volume remained unchanged, and the API remains loopback-only.

Rollback remains maintenance-first: M9 does not implement Knowledge routes. Preserve the additive schema, private image volume and paired backup; do not expose unrestricted M9 writes after Knowledge data exists without separate approval. Full backup restore, host reboot recovery, PostgreSQL failure recovery and production-scale migration locking remain unverified. The frontend HTML returned through Cloudflare included its challenge script, so its raw HTTPS body hash differed from the local deployed index; content-hashed asset references and public Knowledge bundle bytes matched the release.
