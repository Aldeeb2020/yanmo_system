CREATE TABLE record_file_versions (
    id TEXT PRIMARY KEY NOT NULL,
    kind TEXT NOT NULL,
    record_id TEXT NOT NULL,
    document_id TEXT NOT NULL,
    position INTEGER NOT NULL CHECK (position > 0),
    uploaded_at TEXT,
    relative_path TEXT NOT NULL UNIQUE,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL CHECK (mime_type IN ('application/pdf', 'image/jpeg', 'image/png')),
    size INTEGER NOT NULL CHECK (size > 0 AND size <= 10485760),
    sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
    UNIQUE (kind, document_id, position),
    FOREIGN KEY (kind, record_id) REFERENCES record_folders(kind, record_id) ON DELETE RESTRICT
);

INSERT INTO record_file_versions
    (id, kind, record_id, document_id, position, relative_path, filename, mime_type, size, sha256)
SELECT lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2)
    || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(lower(hex(randomblob(2))), 2)
    || '-' || lower(hex(randomblob(6))),
    kind, record_id, document_id, 1, relative_path, filename, mime_type, size, sha256
FROM record_files;

DROP TABLE record_files;
ALTER TABLE record_file_versions RENAME TO record_files;
CREATE INDEX record_files_by_record ON record_files(kind, record_id);

CREATE VIEW current_record_files AS
SELECT f.*, f.position AS version_count FROM record_files f
WHERE f.position = (
    SELECT max(v.position) FROM record_files v WHERE v.kind = f.kind AND v.document_id = f.document_id
);
