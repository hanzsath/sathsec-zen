BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '5min';

CREATE TABLE "knowledge_categories" (
  "id" UUID NOT NULL,
  "account_id" UUID NOT NULL,
  "parent_id" UUID,
  "name" VARCHAR(120) NOT NULL,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "archived_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "knowledge_categories_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "knowledge_categories_account_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "knowledge_categories_parent_fkey" FOREIGN KEY ("account_id", "parent_id") REFERENCES "knowledge_categories"("account_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "knowledge_categories_account_id_key" UNIQUE ("account_id", "id"),
  CONSTRAINT "knowledge_categories_account_name_key" UNIQUE ("account_id", "name"),
  CONSTRAINT "knowledge_categories_name_not_blank_check" CHECK (length(trim("name")) > 0),
  CONSTRAINT "knowledge_categories_sort_order_check" CHECK ("sort_order" >= 0),
  CONSTRAINT "knowledge_categories_not_own_parent_check" CHECK ("parent_id" IS NULL OR "parent_id" <> "id")
);
CREATE INDEX "knowledge_categories_account_parent_sort_name_idx" ON "knowledge_categories"("account_id", "parent_id", "sort_order", "name");
CREATE INDEX "knowledge_categories_account_archived_idx" ON "knowledge_categories"("account_id", "archived_at");

CREATE TABLE "knowledge_articles" (
  "id" UUID NOT NULL,
  "account_id" UUID NOT NULL,
  "category_id" UUID,
  "title" VARCHAR(240) NOT NULL,
  "summary" VARCHAR(1000),
  "markdown_body" TEXT NOT NULL DEFAULT '',
  "is_favorite" BOOLEAN NOT NULL DEFAULT FALSE,
  "archived_at" TIMESTAMPTZ(3),
  "source_path" VARCHAR(1024),
  "source_metadata" JSONB,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "knowledge_articles_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "knowledge_articles_account_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "knowledge_articles_category_fkey" FOREIGN KEY ("account_id", "category_id") REFERENCES "knowledge_categories"("account_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "knowledge_articles_account_id_key" UNIQUE ("account_id", "id"),
  CONSTRAINT "knowledge_articles_account_source_path_key" UNIQUE ("account_id", "source_path"),
  CONSTRAINT "knowledge_articles_title_not_blank_check" CHECK (length(trim("title")) > 0),
  CONSTRAINT "knowledge_articles_source_path_relative_check" CHECK ("source_path" IS NULL OR ("source_path" !~ '^/' AND "source_path" !~ '(^|/)\.\.(/|$)' AND "source_path" !~ E'\\\\'))
);
CREATE INDEX "knowledge_articles_account_archive_updated_id_idx" ON "knowledge_articles"("account_id", "archived_at", "updated_at" DESC, "id");
CREATE INDEX "knowledge_articles_account_category_archive_updated_idx" ON "knowledge_articles"("account_id", "category_id", "archived_at", "updated_at" DESC, "id");
CREATE INDEX "knowledge_articles_account_favorite_archive_updated_idx" ON "knowledge_articles"("account_id", "is_favorite", "archived_at", "updated_at" DESC, "id");
CREATE INDEX "knowledge_articles_markdown_search_idx" ON "knowledge_articles" USING GIN (to_tsvector('simple', coalesce("title", '') || ' ' || coalesce("summary", '') || ' ' || "markdown_body")) WHERE "archived_at" IS NULL;

CREATE TABLE "knowledge_tags" (
  "id" UUID NOT NULL,
  "account_id" UUID NOT NULL,
  "name" VARCHAR(80) NOT NULL,
  "normalized_name" VARCHAR(160) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "knowledge_tags_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "knowledge_tags_account_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "knowledge_tags_account_id_key" UNIQUE ("account_id", "id"),
  CONSTRAINT "knowledge_tags_account_normalized_name_key" UNIQUE ("account_id", "normalized_name"),
  CONSTRAINT "knowledge_tags_name_not_blank_check" CHECK (length(trim("name")) > 0)
);
CREATE INDEX "knowledge_tags_account_name_idx" ON "knowledge_tags"("account_id", "name");

CREATE TABLE "knowledge_article_tags" (
  "account_id" UUID NOT NULL,
  "article_id" UUID NOT NULL,
  "tag_id" UUID NOT NULL,
  CONSTRAINT "knowledge_article_tags_pkey" PRIMARY KEY ("article_id", "tag_id"),
  CONSTRAINT "knowledge_article_tags_article_fkey" FOREIGN KEY ("account_id", "article_id") REFERENCES "knowledge_articles"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "knowledge_article_tags_tag_fkey" FOREIGN KEY ("account_id", "tag_id") REFERENCES "knowledge_tags"("account_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "knowledge_article_tags_account_tag_article_idx" ON "knowledge_article_tags"("account_id", "tag_id", "article_id");

CREATE TABLE "knowledge_article_links" (
  "id" UUID NOT NULL,
  "account_id" UUID NOT NULL,
  "source_article_id" UUID NOT NULL,
  "target_article_id" UUID,
  "target_title" VARCHAR(240) NOT NULL,
  "display_text" VARCHAR(240),
  "source_position" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "knowledge_article_links_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "knowledge_article_links_account_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "knowledge_article_links_source_fkey" FOREIGN KEY ("account_id", "source_article_id") REFERENCES "knowledge_articles"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "knowledge_article_links_target_fkey" FOREIGN KEY ("account_id", "target_article_id") REFERENCES "knowledge_articles"("account_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "knowledge_article_links_source_position_key" UNIQUE ("source_article_id", "source_position"),
  CONSTRAINT "knowledge_article_links_no_self_check" CHECK ("target_article_id" IS NULL OR "target_article_id" <> "source_article_id"),
  CONSTRAINT "knowledge_article_links_position_check" CHECK ("source_position" >= 0),
  CONSTRAINT "knowledge_article_links_title_not_blank_check" CHECK (length(trim("target_title")) > 0)
);
CREATE INDEX "knowledge_article_links_account_target_source_idx" ON "knowledge_article_links"("account_id", "target_article_id", "source_article_id");
CREATE INDEX "knowledge_article_links_account_source_idx" ON "knowledge_article_links"("account_id", "source_article_id");

CREATE TABLE "knowledge_article_revisions" (
  "id" UUID NOT NULL,
  "account_id" UUID NOT NULL,
  "article_id" UUID NOT NULL,
  "revision" INTEGER NOT NULL,
  "title" VARCHAR(240) NOT NULL,
  "summary" VARCHAR(1000),
  "markdown_body" TEXT NOT NULL,
  "category_id" UUID,
  "category_name_snapshot" VARCHAR(120),
  "tags_snapshot" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "change_note" VARCHAR(500),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "knowledge_article_revisions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "knowledge_article_revisions_account_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "knowledge_article_revisions_article_fkey" FOREIGN KEY ("account_id", "article_id") REFERENCES "knowledge_articles"("account_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "knowledge_article_revisions_category_fkey" FOREIGN KEY ("account_id", "category_id") REFERENCES "knowledge_categories"("account_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "knowledge_article_revisions_account_id_key" UNIQUE ("account_id", "id"),
  CONSTRAINT "knowledge_article_revisions_article_revision_key" UNIQUE ("article_id", "revision"),
  CONSTRAINT "knowledge_article_revisions_revision_positive_check" CHECK ("revision" > 0),
  CONSTRAINT "knowledge_article_revisions_title_not_blank_check" CHECK (length(trim("title")) > 0)
);
CREATE INDEX "knowledge_article_revisions_account_article_revision_idx" ON "knowledge_article_revisions"("account_id", "article_id", "revision" DESC);

CREATE TABLE "knowledge_attachments" (
  "id" UUID NOT NULL,
  "account_id" UUID NOT NULL,
  "article_id" UUID NOT NULL,
  "storage_key" VARCHAR(80) NOT NULL,
  "original_name" VARCHAR(255) NOT NULL,
  "media_type" VARCHAR(32) NOT NULL,
  "byte_size" INTEGER NOT NULL,
  "sha256" CHAR(64) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "knowledge_attachments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "knowledge_attachments_account_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "knowledge_attachments_article_fkey" FOREIGN KEY ("account_id", "article_id") REFERENCES "knowledge_articles"("account_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "knowledge_attachments_storage_key_key" UNIQUE ("storage_key"),
  CONSTRAINT "knowledge_attachments_account_id_key" UNIQUE ("account_id", "id"),
  CONSTRAINT "knowledge_attachments_storage_key_uuid_check" CHECK ("storage_key" ~ '^[0-9a-f-]{36}$'),
  CONSTRAINT "knowledge_attachments_media_type_check" CHECK ("media_type" IN ('image/jpeg', 'image/png', 'image/webp')),
  CONSTRAINT "knowledge_attachments_byte_size_check" CHECK ("byte_size" BETWEEN 1 AND 5242880),
  CONSTRAINT "knowledge_attachments_sha256_check" CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "knowledge_attachments_original_name_check" CHECK (length(trim("original_name")) BETWEEN 1 AND 255)
);
CREATE INDEX "knowledge_attachments_account_article_created_idx" ON "knowledge_attachments"("account_id", "article_id", "created_at");

CREATE FUNCTION "knowledge_guard_category_tree"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE creates_cycle BOOLEAN; ancestor_depth INTEGER; descendant_depth INTEGER;
BEGIN
  PERFORM account_row."id" FROM "accounts" AS account_row WHERE account_row."id" = NEW."account_id" FOR UPDATE;
  IF NEW."parent_id" IS NULL THEN RETURN NEW; END IF;
  WITH RECURSIVE ancestors("id", "parent_id", "depth", "path") AS (
    SELECT category_row."id", category_row."parent_id", 1, ARRAY[category_row."id"]
    FROM "knowledge_categories" AS category_row
    WHERE category_row."account_id" = NEW."account_id" AND category_row."id" = NEW."parent_id"
    UNION ALL
    SELECT parent_row."id", parent_row."parent_id", ancestors."depth" + 1, ancestors."path" || parent_row."id"
    FROM "knowledge_categories" AS parent_row
    JOIN ancestors ON parent_row."id" = ancestors."parent_id"
    WHERE parent_row."account_id" = NEW."account_id" AND ancestors."depth" < 9 AND NOT parent_row."id" = ANY(ancestors."path")
  )
  SELECT coalesce(bool_or(ancestors."id" = NEW."id"), false), max(ancestors."depth")
  INTO creates_cycle, ancestor_depth FROM ancestors;
  IF creates_cycle THEN RAISE EXCEPTION 'knowledge category hierarchy cycle' USING ERRCODE = '23514'; END IF;
  WITH RECURSIVE descendants("id", "depth", "path") AS (
    SELECT child_row."id", 1, ARRAY[child_row."id"]
    FROM "knowledge_categories" AS child_row
    WHERE child_row."account_id" = NEW."account_id" AND child_row."parent_id" = NEW."id"
    UNION ALL
    SELECT child_row."id", descendants."depth" + 1, descendants."path" || child_row."id"
    FROM "knowledge_categories" AS child_row
    JOIN descendants ON child_row."parent_id" = descendants."id"
    WHERE child_row."account_id" = NEW."account_id" AND descendants."depth" < 9 AND NOT child_row."id" = ANY(descendants."path")
  )
  SELECT coalesce(max(descendants."depth"), 0) INTO descendant_depth FROM descendants;
  IF coalesce(ancestor_depth, 0) + 1 + descendant_depth > 8 THEN RAISE EXCEPTION 'knowledge category hierarchy depth exceeded' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "knowledge_categories_tree_guard"
BEFORE INSERT OR UPDATE OF "account_id", "parent_id" ON "knowledge_categories"
FOR EACH ROW EXECUTE FUNCTION "knowledge_guard_category_tree"();

CREATE FUNCTION "knowledge_guard_revision_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'knowledge article revisions are immutable' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER "knowledge_article_revisions_immutable"
BEFORE UPDATE OR DELETE ON "knowledge_article_revisions"
FOR EACH ROW EXECUTE FUNCTION "knowledge_guard_revision_immutable"();

GRANT SELECT, INSERT, UPDATE ON TABLE "knowledge_categories", "knowledge_articles", "knowledge_tags" TO sathsec_zen_app;
GRANT SELECT, INSERT, DELETE ON TABLE "knowledge_article_tags", "knowledge_article_links" TO sathsec_zen_app;
GRANT SELECT, INSERT ON TABLE "knowledge_attachments", "knowledge_article_revisions" TO sathsec_zen_app;
REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE "knowledge_categories", "knowledge_articles", "knowledge_tags", "knowledge_attachments", "knowledge_article_revisions" FROM sathsec_zen_app;
REVOKE UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE "knowledge_attachments", "knowledge_article_revisions" FROM sathsec_zen_app;
REVOKE ALL ON FUNCTION "knowledge_guard_category_tree"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "knowledge_guard_revision_immutable"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "knowledge_guard_category_tree"(), "knowledge_guard_revision_immutable"() TO sathsec_zen_app;

COMMIT;
