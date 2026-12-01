CREATE TABLE audit_events (
    id INTEGER PRIMARY KEY,
    event_type TEXT NOT NULL CHECK (event_type IN ('create', 'update', 'delete')),
    kind TEXT NOT NULL CHECK (kind IN ('cars', 'owners', 'people')),
    record_id TEXT NOT NULL,
    actor TEXT NOT NULL,
    changed_fields TEXT NOT NULL,
    occurred_at TEXT NOT NULL
);

CREATE INDEX audit_by_record ON audit_events(kind, record_id, id);
