CREATE TABLE cases (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    reference TEXT,
    category TEXT,
    company_id TEXT REFERENCES owners(id) ON DELETE RESTRICT,
    owner TEXT,
    department TEXT,
    description TEXT,
    priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
    due_date TEXT,
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX cases_company ON cases(company_id);
CREATE INDEX cases_recent ON cases(updated_at DESC, id);

CREATE TRIGGER cases_company_on_insert BEFORE INSERT ON cases
WHEN NEW.company_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM owners WHERE id = NEW.company_id AND type = 'company'
)
BEGIN
    SELECT RAISE(ABORT, 'Case company must be a registered company');
END;

CREATE TRIGGER cases_company_on_update BEFORE UPDATE OF company_id ON cases
WHEN NEW.company_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM owners WHERE id = NEW.company_id AND type = 'company'
)
BEGIN
    SELECT RAISE(ABORT, 'Case company must be a registered company');
END;

CREATE TABLE case_stages (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE RESTRICT,
    position INTEGER NOT NULL CHECK (typeof(position) = 'integer' AND position > 0),
    title TEXT NOT NULL,
    description TEXT,
    notes TEXT,
    assignee TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'blocked', 'completed')),
    due_date TEXT,
    started_at TEXT,
    completed_at TEXT,
    UNIQUE (case_id, position)
);

CREATE TABLE case_files (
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
    size INTEGER NOT NULL CHECK (size > 0 AND size <= 10485760),
    sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
    uploaded_at TEXT NOT NULL,
    uploaded_by TEXT NOT NULL
);

CREATE INDEX case_files_stage ON case_files(stage_id);

CREATE TABLE case_events (
    id INTEGER PRIMARY KEY,
    case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE RESTRICT,
    event TEXT NOT NULL CHECK (event IN (
        'case_created', 'case_updated', 'case_archived', 'case_reopened',
        'stage_created', 'stage_updated', 'stage_moved', 'stage_status_changed', 'stage_deleted',
        'file_added', 'file_renamed', 'file_deleted'
    )),
    stage_id TEXT,
    stage_title TEXT,
    file_title TEXT,
    actor TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    details TEXT NOT NULL CHECK (json_valid(details))
);

CREATE INDEX case_events_case ON case_events(case_id, id DESC);

CREATE VIEW case_overview AS
SELECT overview.*,
    CASE
        WHEN archived = 1 THEN 'archived'
        WHEN total_stages > 0 AND completed_stages = total_stages THEN 'completed'
        WHEN current_stage_status = 'blocked' THEN 'blocked'
        WHEN current_stage_status = 'in_progress' OR completed_stages > 0 THEN 'in_progress'
        ELSE 'pending'
    END AS status
FROM (
    SELECT c.*, company.name AS company_name,
        next.id AS current_stage_id, next.title AS current_stage_title, next.status AS current_stage_status,
        (SELECT count(*) FROM case_stages s WHERE s.case_id = c.id) AS total_stages,
        (SELECT count(*) FROM case_stages s WHERE s.case_id = c.id AND s.status = 'completed') AS completed_stages,
        (SELECT count(*) FROM case_stages s JOIN case_files f ON f.stage_id = s.id
         WHERE s.case_id = c.id) AS file_count
    FROM cases c
    LEFT JOIN owners company ON company.id = c.company_id
    LEFT JOIN case_stages next ON next.id = (
        SELECT s.id FROM case_stages s
        WHERE s.case_id = c.id AND s.status <> 'completed'
        ORDER BY (s.status = 'pending'), s.position
        LIMIT 1
    )
) overview;

UPDATE users SET permissions = json_insert(permissions, '$[#]', 'cases:view')
WHERE EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'users:admin')
  AND NOT EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'cases:view');

UPDATE users SET permissions = json_insert(permissions, '$[#]', 'cases:edit')
WHERE EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'users:admin')
  AND NOT EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'cases:edit');
