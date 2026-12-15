-- The immutable origin survives cabinet changes. Restores can only reconnect to the same parent.
CREATE TABLE archive_documents (
    id TEXT PRIMARY KEY,
    origin_id TEXT NOT NULL,
    archive_id TEXT REFERENCES archive_files(id),
    trash_id TEXT REFERENCES trash_entries(id),
    name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
    category TEXT NOT NULL CHECK (length(category) BETWEEN 1 AND 80),
    reference_number TEXT,
    document_date TEXT,
    notes TEXT,
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
    updated_at TEXT NOT NULL,
    CHECK ((archive_id IS NOT NULL AND archive_id = origin_id AND trash_id IS NULL)
        OR (archive_id IS NULL AND trash_id IS NOT NULL))
) STRICT;

CREATE INDEX archive_documents_by_file ON archive_documents(archive_id, updated_at DESC, id);
CREATE INDEX archive_documents_in_trash ON archive_documents(trash_id) WHERE trash_id IS NOT NULL;

-- Versions are immutable. A trashed document still owns its files, including in backups.
CREATE TABLE archive_document_versions (
    id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL REFERENCES archive_documents(id),
    version_number INTEGER NOT NULL CHECK (version_number > 0),
    relative_path TEXT NOT NULL UNIQUE,
    original_filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size INTEGER NOT NULL CHECK (size BETWEEN 1 AND 31457280),
    sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
    uploaded_at TEXT NOT NULL,
    uploaded_by TEXT NOT NULL,
    UNIQUE (document_id, version_number)
) STRICT;
CREATE INDEX archive_version_digest ON archive_document_versions(sha256, document_id);
