-- Freeze the previously visible status, including the status retained under archive.
UPDATE cases SET workflow_status = (SELECT derived_status FROM case_overview WHERE id = cases.id)
WHERE workflow_status IS NULL;
DROP VIEW case_overview;

CREATE TABLE case_stages_new (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE RESTRICT,
    position INTEGER NOT NULL CHECK (typeof(position) = 'integer' AND position > 0),
    title TEXT NOT NULL,
    description TEXT,
    notes TEXT,
    assignee TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN (
    'pending', 'preparing_documents', 'awaiting_management_approval', 'management_approved',
    'in_progress', 'government_processing', 'awaiting_payment', 'paid', 'awaiting_agency_visit',
    'awaiting_agency_reply', 'awaiting_requirements', 'processed', 'completed', 'stopped_by_management',
    'blocked', 'awaiting_management_direction', 'awaiting_external_approval', 'unable_to_complete',
    'agency_rejected', 'cancelled', 'reviewed', 'needs_revision', 'returned_to_employee',
    'submitted_to_agency', 'awaiting_approval_issuance', 'approval_issued', 'awaiting_invoice', 'awaiting_documents'
)),
    due_date TEXT,
    started_at TEXT,
    completed_at TEXT,
    UNIQUE (case_id, position)
);
INSERT INTO case_stages_new SELECT * FROM case_stages;
DROP TABLE case_stages;
ALTER TABLE case_stages_new RENAME TO case_stages;

CREATE VIEW case_overview AS
SELECT c.*, CASE WHEN c.archived = 1 THEN 'archived' ELSE coalesce(c.workflow_status, 'pending') END AS status, company.name AS company_name,
    coalesce(creator.name, c.creator_login) AS creator_name,
    coalesce(assignee.name, c.assignee_login) AS assignee_name,
    next.id AS current_stage_id, next.title AS current_stage_title, next.status AS current_stage_status,
    (SELECT count(*) FROM case_stages s WHERE s.case_id = c.id) AS total_stages,
    (SELECT count(*) FROM case_stages s WHERE s.case_id = c.id AND s.status IN ('completed', 'processed')) AS completed_stages,
    (SELECT count(*) FROM case_stages s JOIN case_files f ON f.stage_id = s.id
     WHERE s.case_id = c.id) AS file_count
FROM cases c
LEFT JOIN owners company ON company.id = c.company_id
LEFT JOIN users creator ON creator.id = c.creator_user_id
LEFT JOIN users assignee ON assignee.id = c.assignee_user_id
LEFT JOIN case_stages next ON next.id = (
    SELECT s.id FROM case_stages s
    WHERE s.case_id = c.id AND s.status NOT IN ('completed', 'processed')
    ORDER BY (s.status = 'pending'), s.position
    LIMIT 1
);
