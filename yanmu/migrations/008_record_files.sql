CREATE TABLE record_folders (
    kind TEXT NOT NULL CHECK (kind IN ('cars', 'assets', 'people', 'owners')),
    record_id TEXT NOT NULL,
    relative_path TEXT NOT NULL UNIQUE,
    PRIMARY KEY (kind, record_id)
);

CREATE TABLE record_files (
    kind TEXT NOT NULL,
    record_id TEXT NOT NULL,
    document_id TEXT NOT NULL,
    relative_path TEXT NOT NULL UNIQUE,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL CHECK (mime_type IN ('application/pdf', 'image/jpeg', 'image/png')),
    size INTEGER NOT NULL CHECK (size > 0 AND size <= 10485760),
    sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
    PRIMARY KEY (kind, document_id),
    FOREIGN KEY (kind, record_id) REFERENCES record_folders(kind, record_id) ON DELETE RESTRICT
);

CREATE INDEX record_files_by_record ON record_files(kind, record_id);

CREATE TABLE record_documents (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('cars', 'people')),
    record_id TEXT NOT NULL,
    category TEXT NOT NULL,
    name TEXT NOT NULL,
    authority TEXT,
    reference_number TEXT,
    issue_date TEXT,
    due_date TEXT,
    notes TEXT,
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    FOREIGN KEY (kind, record_id) REFERENCES record_folders(kind, record_id) ON DELETE RESTRICT
);

CREATE INDEX record_documents_by_record ON record_documents(kind, record_id);

CREATE TRIGGER cars_keep_record_documents BEFORE DELETE ON cars
WHEN EXISTS (SELECT 1 FROM record_documents WHERE kind = 'cars' AND record_id = OLD.id)
BEGIN
    SELECT RAISE(ABORT, 'Car has retained documents');
END;

CREATE TRIGGER people_keep_record_documents BEFORE DELETE ON people
WHEN EXISTS (SELECT 1 FROM record_documents WHERE kind = 'people' AND record_id = OLD.id)
BEGIN
    SELECT RAISE(ABORT, 'Person has retained documents');
END;

CREATE TABLE record_document_events (
    id INTEGER PRIMARY KEY,
    event_type TEXT NOT NULL CHECK (event_type IN ('create', 'update')),
    kind TEXT NOT NULL CHECK (kind IN ('cars', 'people')),
    record_id TEXT NOT NULL,
    document_id TEXT NOT NULL REFERENCES record_documents(id) ON DELETE RESTRICT,
    actor TEXT NOT NULL,
    changed_fields TEXT NOT NULL,
    occurred_at TEXT NOT NULL
);

CREATE INDEX record_document_events_by_record ON record_document_events(kind, record_id, id);

UPDATE users SET permissions = json_insert(permissions, '$[#]', 'record_docs:view')
WHERE EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'users:admin')
  AND NOT EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'record_docs:view');

UPDATE users SET permissions = json_insert(permissions, '$[#]', 'record_docs:edit')
WHERE EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'users:admin')
  AND NOT EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'record_docs:edit');
