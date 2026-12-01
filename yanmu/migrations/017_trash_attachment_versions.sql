CREATE TABLE trash_attachment_versions (
    entry_id TEXT NOT NULL REFERENCES trash_entries(id) ON DELETE CASCADE,
    version_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('cars', 'people', 'owners', 'assets')),
    record_id TEXT NOT NULL,
    document_id TEXT NOT NULL,
    position INTEGER NOT NULL CHECK (position > 0),
    uploaded_at TEXT,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    data BLOB NOT NULL,
    exclusive_restore INTEGER NOT NULL CHECK (exclusive_restore IN (0, 1)),
    PRIMARY KEY (entry_id, version_id),
    UNIQUE (entry_id, position)
);
