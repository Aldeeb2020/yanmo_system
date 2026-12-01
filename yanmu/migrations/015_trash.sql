CREATE TABLE trash_entries (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    actor TEXT NOT NULL,
    deleted_at TEXT NOT NULL,
    snapshot TEXT NOT NULL CHECK (json_valid(snapshot))
);

CREATE INDEX trash_entries_by_date ON trash_entries(deleted_at DESC, id);

CREATE TABLE trash_attachments (
    entry_id TEXT PRIMARY KEY REFERENCES trash_entries(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('cars', 'people', 'owners', 'assets')),
    record_id TEXT NOT NULL,
    document_id TEXT NOT NULL,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    data BLOB NOT NULL
);
