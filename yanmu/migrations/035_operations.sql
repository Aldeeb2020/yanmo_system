CREATE TABLE system_events (
    id INTEGER PRIMARY KEY,
    occurred_at INTEGER NOT NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('ok','failed','warning')),
    detail TEXT NOT NULL,
    backup_id TEXT
);
CREATE INDEX system_events_action ON system_events(action, id);
CREATE INDEX system_events_backup ON system_events(backup_id, id);

CREATE TABLE session_details (
    token_hash TEXT PRIMARY KEY REFERENCES sessions(token_hash) ON DELETE CASCADE,
    public_id TEXT NOT NULL UNIQUE DEFAULT (lower(hex(randomblob(16)))),
    device TEXT,
    address TEXT
);
INSERT INTO session_details(token_hash) SELECT token_hash FROM sessions;
CREATE TRIGGER track_session AFTER INSERT ON sessions BEGIN
    INSERT INTO session_details(token_hash) VALUES (NEW.token_hash);
END;
