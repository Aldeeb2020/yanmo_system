ALTER TABLE owners ADD COLUMN legal_form TEXT CHECK (legal_form IN (
    'llc', 'single_member_llc', 'joint_stock', 'simplified_joint_stock',
    'general_partnership', 'limited_partnership', 'other'
));

CREATE TABLE company_documents (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES owners(id) ON DELETE RESTRICT,
    category TEXT NOT NULL,
    name TEXT NOT NULL,
    authority TEXT,
    reference_number TEXT,
    issue_date TEXT,
    due_date TEXT,
    notes TEXT,
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
);

CREATE INDEX company_documents_company ON company_documents(company_id);
CREATE INDEX company_documents_due ON company_documents(due_date) WHERE archived = 0;

CREATE TRIGGER company_documents_company_on_insert BEFORE INSERT ON company_documents
WHEN NOT EXISTS (SELECT 1 FROM owners WHERE id = NEW.company_id AND type = 'company')
BEGIN
    SELECT RAISE(ABORT, 'Document owner must be a registered company');
END;

CREATE TRIGGER company_documents_company_on_update BEFORE UPDATE OF company_id ON company_documents
WHEN NOT EXISTS (SELECT 1 FROM owners WHERE id = NEW.company_id AND type = 'company')
BEGIN
    SELECT RAISE(ABORT, 'Document owner must be a registered company');
END;

CREATE TABLE company_document_attachments (
    document_id TEXT PRIMARY KEY REFERENCES company_documents(id) ON DELETE RESTRICT,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL CHECK (mime_type IN ('application/pdf', 'image/jpeg', 'image/png')),
    size INTEGER NOT NULL CHECK (size > 0 AND size <= 10485760),
    data BLOB NOT NULL,
    CHECK (length(data) = size)
);

CREATE TABLE company_document_events (
    id INTEGER PRIMARY KEY,
    event_type TEXT NOT NULL CHECK (event_type IN ('create', 'update')),
    record_id TEXT NOT NULL REFERENCES company_documents(id) ON DELETE RESTRICT,
    company_id TEXT NOT NULL REFERENCES owners(id) ON DELETE RESTRICT,
    actor TEXT NOT NULL,
    changed_fields TEXT NOT NULL,
    occurred_at TEXT NOT NULL
);

CREATE INDEX company_document_events_company ON company_document_events(company_id, id);

UPDATE users SET permissions = json_insert(permissions, '$[#]', 'company_docs:view')
WHERE EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'users:admin')
  AND NOT EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'company_docs:view');

UPDATE users SET permissions = json_insert(permissions, '$[#]', 'company_docs:edit')
WHERE EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'users:admin')
  AND NOT EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'company_docs:edit');
