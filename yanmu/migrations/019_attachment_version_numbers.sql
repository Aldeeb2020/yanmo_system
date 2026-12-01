ALTER TABLE record_files ADD COLUMN version_number INTEGER NOT NULL DEFAULT 1
    CHECK (typeof(version_number) = 'integer' AND version_number BETWEEN 1 AND 999999999);
UPDATE record_files SET version_number = position;
CREATE UNIQUE INDEX record_files_by_version_number ON record_files(kind, document_id, version_number);

ALTER TABLE trash_attachment_versions ADD COLUMN version_number INTEGER
    CHECK (version_number IS NULL OR (typeof(version_number) = 'integer' AND version_number BETWEEN 1 AND 999999999));
