CREATE TABLE pending_file_deletions (
    relative_path TEXT PRIMARY KEY
);

ALTER TABLE asset_events RENAME TO prior_asset_events;
CREATE TABLE asset_events (
    id INTEGER PRIMARY KEY,
    event_type TEXT NOT NULL CHECK (event_type IN ('create', 'update', 'delete')),
    kind TEXT NOT NULL CHECK (kind IN ('assets', 'asset_documents')),
    record_id TEXT NOT NULL,
    asset_id TEXT NOT NULL,
    actor TEXT NOT NULL,
    changed_fields TEXT NOT NULL,
    occurred_at TEXT NOT NULL
);
INSERT INTO asset_events SELECT * FROM prior_asset_events;
DROP TABLE prior_asset_events;
CREATE INDEX asset_events_record ON asset_events(asset_id, id);

ALTER TABLE company_document_events RENAME TO prior_company_document_events;
CREATE TABLE company_document_events (
    id INTEGER PRIMARY KEY,
    event_type TEXT NOT NULL CHECK (event_type IN ('create', 'update', 'delete')),
    record_id TEXT NOT NULL,
    company_id TEXT NOT NULL,
    actor TEXT NOT NULL,
    changed_fields TEXT NOT NULL,
    occurred_at TEXT NOT NULL
);
INSERT INTO company_document_events SELECT * FROM prior_company_document_events;
DROP TABLE prior_company_document_events;
CREATE INDEX company_document_events_company ON company_document_events(company_id, id);

ALTER TABLE record_document_events RENAME TO prior_record_document_events;
CREATE TABLE record_document_events (
    id INTEGER PRIMARY KEY,
    event_type TEXT NOT NULL CHECK (event_type IN ('create', 'update', 'delete')),
    kind TEXT NOT NULL CHECK (kind IN ('cars', 'people')),
    record_id TEXT NOT NULL,
    document_id TEXT NOT NULL,
    actor TEXT NOT NULL,
    changed_fields TEXT NOT NULL,
    occurred_at TEXT NOT NULL
);
INSERT INTO record_document_events SELECT * FROM prior_record_document_events;
DROP TABLE prior_record_document_events;
CREATE INDEX record_document_events_by_record ON record_document_events(kind, record_id, id);
