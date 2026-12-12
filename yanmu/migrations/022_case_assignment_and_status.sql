ALTER TABLE cases ADD COLUMN creator_user_id TEXT;
ALTER TABLE cases ADD COLUMN creator_login TEXT;
ALTER TABLE cases ADD COLUMN assignee_user_id TEXT;
ALTER TABLE cases ADD COLUMN assignee_login TEXT;
ALTER TABLE cases ADD COLUMN workflow_status TEXT CHECK (workflow_status IN (
    'pending', 'preparing_documents', 'awaiting_management_approval', 'management_approved',
    'in_progress', 'government_processing', 'awaiting_payment', 'paid', 'awaiting_agency_visit',
    'awaiting_agency_reply', 'awaiting_requirements', 'processed', 'completed', 'stopped_by_management',
    'blocked', 'awaiting_management_direction', 'awaiting_external_approval', 'unable_to_complete',
    'agency_rejected', 'cancelled', 'reviewed', 'needs_revision', 'returned_to_employee',
    'submitted_to_agency', 'awaiting_approval_issuance', 'approval_issued', 'awaiting_invoice', 'awaiting_documents'
));

-- Old events recorded a login rather than a user ID. Keep ambiguous cases visible to administrators only.
WITH creation AS (
    SELECT case_id, min(actor) AS actor, min(occurred_at) AS occurred_at
    FROM case_events WHERE event = 'case_created' GROUP BY case_id HAVING count(*) = 1
), owners_at_creation AS (
    SELECT creation.case_id, creation.actor, account.id AS user_id
    FROM creation
    LEFT JOIN users account ON account.login = creation.actor AND NOT EXISTS (
        SELECT 1 FROM account_events e
        WHERE e.record_id = account.id AND e.occurred_at > creation.occurred_at
          AND (e.event_type = 'create' OR (e.event_type = 'update' AND (
              NOT json_valid(e.changed_fields) OR EXISTS (
                  SELECT 1 FROM json_each(CASE WHEN json_valid(e.changed_fields) THEN e.changed_fields ELSE '[]' END)
                  WHERE value = 'login'
              )
          )))
    )
)
UPDATE cases SET creator_user_id = legacy.user_id, creator_login = legacy.actor,
    assignee_user_id = legacy.user_id,
    assignee_login = CASE WHEN legacy.user_id IS NOT NULL THEN legacy.actor END
FROM owners_at_creation legacy WHERE cases.id = legacy.case_id;

CREATE INDEX cases_by_assignee ON cases(assignee_user_id, updated_at DESC, id);
CREATE INDEX cases_by_creator ON cases(creator_user_id, updated_at DESC, id);

-- Stable IDs remain on the case when a user is deleted and restored from the trash.
CREATE TRIGGER cases_keep_creator BEFORE UPDATE OF creator_user_id, creator_login ON cases
WHEN NEW.creator_user_id IS NOT OLD.creator_user_id OR NEW.creator_login IS NOT OLD.creator_login
BEGIN
    SELECT RAISE(ABORT, 'Case creator is immutable');
END;

ALTER TABLE case_events RENAME TO case_events_legacy;

CREATE TABLE case_events (
    id INTEGER PRIMARY KEY,
    case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE RESTRICT,
    event TEXT NOT NULL CHECK (event IN (
        'case_created', 'case_updated', 'case_archived', 'case_reopened', 'case_transferred', 'case_status_changed',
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

INSERT INTO case_events (id, case_id, event, stage_id, stage_title, file_title, actor, occurred_at, details)
SELECT id, case_id, event, stage_id, stage_title, file_title, actor, occurred_at, details FROM case_events_legacy;
DROP TABLE case_events_legacy;
CREATE INDEX case_events_case ON case_events(case_id, id DESC);

DROP VIEW case_overview;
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
