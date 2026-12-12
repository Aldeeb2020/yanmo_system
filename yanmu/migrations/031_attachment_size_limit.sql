DROP VIEW current_record_files;
DROP VIEW case_overview;

CREATE TABLE record_files_next (
    id TEXT PRIMARY KEY NOT NULL,
    kind TEXT NOT NULL,
    record_id TEXT NOT NULL,
    document_id TEXT NOT NULL,
    position INTEGER NOT NULL CHECK (position > 0),
    uploaded_at TEXT,
    relative_path TEXT NOT NULL UNIQUE,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL CHECK (mime_type IN ('application/pdf', 'image/jpeg', 'image/png')),
    size INTEGER NOT NULL CHECK (size > 0 AND size <= 31457280),
    sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
    original_filename TEXT,
    version_number INTEGER NOT NULL DEFAULT 1
        CHECK (typeof(version_number) = 'integer' AND version_number BETWEEN 1 AND 999999999),
    UNIQUE (kind, document_id, position),
    FOREIGN KEY (kind, record_id) REFERENCES record_folders(kind, record_id) ON DELETE RESTRICT
);

INSERT INTO record_files_next (id, kind, record_id, document_id, position, uploaded_at, relative_path, filename,
    mime_type, size, sha256, original_filename, version_number)
SELECT id, kind, record_id, document_id, position, uploaded_at, relative_path, filename,
    mime_type, size, sha256, original_filename, version_number
FROM record_files;

DROP TABLE record_files;
ALTER TABLE record_files_next RENAME TO record_files;
CREATE INDEX record_files_by_record ON record_files(kind, record_id);
CREATE UNIQUE INDEX record_files_by_version_number ON record_files(kind, document_id, version_number);

CREATE TABLE case_files_next (
    id TEXT PRIMARY KEY,
    stage_id TEXT NOT NULL REFERENCES case_stages(id) ON DELETE RESTRICT,
    title TEXT NOT NULL,
    relative_path TEXT NOT NULL UNIQUE,
    filename TEXT NOT NULL,
    original_filename TEXT,
    mime_type TEXT NOT NULL CHECK (mime_type IN (
        'application/pdf', 'image/jpeg', 'image/png',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    )),
    size INTEGER NOT NULL CHECK (size > 0 AND size <= 31457280),
    sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
    uploaded_at TEXT NOT NULL,
    uploaded_by TEXT NOT NULL
);

INSERT INTO case_files_next (id, stage_id, title, relative_path, filename, original_filename,
    mime_type, size, sha256, uploaded_at, uploaded_by)
SELECT id, stage_id, title, relative_path, filename, original_filename,
    mime_type, size, sha256, uploaded_at, uploaded_by
FROM case_files;

DROP TABLE case_files;
ALTER TABLE case_files_next RENAME TO case_files;
CREATE INDEX case_files_stage ON case_files(stage_id);

CREATE TABLE asset_attachments_next (
    document_id TEXT PRIMARY KEY REFERENCES asset_documents(id) ON DELETE RESTRICT,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL CHECK (mime_type IN ('application/pdf', 'image/jpeg', 'image/png')),
    size INTEGER NOT NULL CHECK (size > 0 AND size <= 31457280),
    data BLOB NOT NULL,
    CHECK (length(data) = size)
);

INSERT INTO asset_attachments_next (document_id, filename, mime_type, size, data)
SELECT document_id, filename, mime_type, size, data FROM asset_attachments;

DROP TABLE asset_attachments;
ALTER TABLE asset_attachments_next RENAME TO asset_attachments;

CREATE TABLE company_document_attachments_next (
    document_id TEXT PRIMARY KEY REFERENCES company_documents(id) ON DELETE RESTRICT,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL CHECK (mime_type IN ('application/pdf', 'image/jpeg', 'image/png')),
    size INTEGER NOT NULL CHECK (size > 0 AND size <= 31457280),
    data BLOB NOT NULL,
    CHECK (length(data) = size)
);

INSERT INTO company_document_attachments_next (document_id, filename, mime_type, size, data)
SELECT document_id, filename, mime_type, size, data FROM company_document_attachments;

DROP TABLE company_document_attachments;
ALTER TABLE company_document_attachments_next RENAME TO company_document_attachments;

CREATE VIEW current_record_files AS
SELECT f.*, f.position AS version_count FROM record_files f
WHERE f.position = (
    SELECT max(v.position) FROM record_files v WHERE v.kind = f.kind AND v.document_id = f.document_id
);

CREATE VIEW case_overview AS
SELECT workflow.*,
    CASE WHEN archived = 1 THEN 'archived' ELSE coalesce(workflow_status, derived_status) END AS status
FROM (
    SELECT overview.*,
        CASE
            WHEN total_stages > 0 AND completed_stages = total_stages THEN 'completed'
            WHEN current_stage_status = 'blocked' THEN 'blocked'
            WHEN current_stage_status = 'in_progress' OR completed_stages > 0 THEN 'in_progress'
            ELSE 'pending'
        END AS derived_status
    FROM (
        SELECT c.*, company.name AS company_name,
            coalesce(creator.name, c.creator_login) AS creator_name,
            coalesce(assignee.name, c.assignee_login) AS assignee_name,
            next.id AS current_stage_id, next.title AS current_stage_title, next.status AS current_stage_status,
            (SELECT count(*) FROM case_stages s WHERE s.case_id = c.id) AS total_stages,
            (SELECT count(*) FROM case_stages s WHERE s.case_id = c.id AND s.status = 'completed') AS completed_stages,
            (SELECT count(*) FROM case_stages s JOIN case_files f ON f.stage_id = s.id
             WHERE s.case_id = c.id) AS file_count
        FROM cases c
        LEFT JOIN owners company ON company.id = c.company_id
        LEFT JOIN users creator ON creator.id = c.creator_user_id
        LEFT JOIN users assignee ON assignee.id = c.assignee_user_id
        LEFT JOIN case_stages next ON next.id = (
            SELECT s.id FROM case_stages s
            WHERE s.case_id = c.id AND s.status <> 'completed'
            ORDER BY (s.status = 'pending'), s.position
            LIMIT 1
        )
    ) overview
) workflow;
