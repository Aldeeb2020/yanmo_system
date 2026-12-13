CREATE TABLE archive_files (
    id TEXT PRIMARY KEY,
    cabinet_no INTEGER NOT NULL CHECK (cabinet_no BETWEEN 1 AND 999999),
    file_no INTEGER NOT NULL CHECK (file_no BETWEEN 1 AND 999999),
    code TEXT GENERATED ALWAYS AS (cabinet_no || '_' || file_no) VIRTUAL,
    name TEXT NOT NULL CHECK (length(name) <= 500),
    notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 4000),
    extra_notes TEXT NOT NULL DEFAULT '' CHECK (length(extra_notes) <= 4000),
    state TEXT GENERATED ALWAYS AS (
        CASE WHEN trim(name) = '' THEN 'unnamed'
             WHEN trim(name) IN ('فاضى', 'فاضي', 'فارغ', 'خالي', 'خالى') THEN 'vacant'
             ELSE 'filed' END
    ) VIRTUAL,
    source_code TEXT,
    source_row INTEGER,
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
    updated_at TEXT NOT NULL,
    UNIQUE (cabinet_no, file_no)
) STRICT;

-- History outlives the active row so that a restored file keeps its original register.
CREATE TABLE archive_events (
    id INTEGER PRIMARY KEY,
    record_id TEXT NOT NULL,
    actor TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    event_type TEXT NOT NULL CHECK (event_type IN ('create','update','delete','restore','import_row','archive_import')),
    changed_fields TEXT NOT NULL CHECK (json_valid(changed_fields)),
    snapshot TEXT NOT NULL CHECK (json_valid(snapshot))
) STRICT;

CREATE INDEX archive_history ON archive_events(record_id, id DESC);
CREATE UNIQUE INDEX archive_import_once ON archive_events(record_id) WHERE event_type = 'archive_import';
