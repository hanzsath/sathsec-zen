-- Add a separate lifecycle marker for archived recurring activities.
-- Existing rows remain unarchived; no routine or historical version is changed.
ALTER TABLE "routines"
  ADD COLUMN "archived_at" TIMESTAMPTZ(3);
