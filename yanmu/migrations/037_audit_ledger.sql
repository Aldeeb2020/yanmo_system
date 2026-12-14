-- No cascading references. History must survive deletions and changes of login.
CREATE TABLE audit_ledger (
    id INTEGER PRIMARY KEY,
    source TEXT,
    source_id INTEGER,
    legacy_key TEXT UNIQUE,
    occurred_at INTEGER NOT NULL,
    section TEXT NOT NULL,
    action TEXT NOT NULL,
    category TEXT NOT NULL,
    outcome TEXT NOT NULL CHECK(outcome IN ('ok', 'warning', 'failed', 'denied')),
    actor TEXT NOT NULL,
    actor_id TEXT,
    actor_name TEXT,
    device TEXT,
    address TEXT,
    record_id TEXT,
    title TEXT NOT NULL,
    detail TEXT NOT NULL,
    changes TEXT NOT NULL CHECK(json_valid(changes) AND json_type(changes) = 'array'),
    historical INTEGER NOT NULL CHECK(historical IN (0, 1)),
    UNIQUE(source, source_id)
);
CREATE INDEX audit_time ON audit_ledger(occurred_at DESC, id DESC);
CREATE INDEX audit_record ON audit_ledger(section, record_id, occurred_at DESC, id DESC);
CREATE INDEX audit_actor ON audit_ledger(actor, occurred_at DESC, id DESC);
CREATE INDEX audit_outcome ON audit_ledger(outcome, occurred_at DESC, id DESC);
-- REPLACE can otherwise bypass DELETE triggers on connections with recursive_triggers off.
CREATE TRIGGER audit_no_replacement BEFORE INSERT ON audit_ledger
WHEN EXISTS (SELECT 1 FROM audit_ledger WHERE id=NEW.id OR legacy_key=NEW.legacy_key
             OR (source=NEW.source AND source_id=NEW.source_id))
BEGIN SELECT raise(ABORT, 'Audit events cannot be replaced'); END;
CREATE TRIGGER audit_keep_history BEFORE DELETE ON audit_ledger
BEGIN SELECT raise(ABORT, 'Audit events cannot be removed'); END;
CREATE TRIGGER audit_keep_original BEFORE UPDATE ON audit_ledger
BEGIN SELECT raise(ABORT, 'Audit events cannot be edited'); END;
