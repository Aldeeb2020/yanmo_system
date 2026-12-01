CREATE TABLE assets (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    company_id TEXT NOT NULL REFERENCES owners(id) ON DELETE RESTRICT,
    owner_type TEXT NOT NULL CHECK (owner_type IN ('company', 'person')),
    owner_name TEXT,
    property_type TEXT NOT NULL CHECK (property_type IN ('land', 'building', 'unit')),
    use TEXT NOT NULL CHECK (use IN ('residential', 'commercial', 'mixed', 'industrial', 'agricultural', 'other')),
    city TEXT NOT NULL,
    district TEXT,
    address TEXT,
    area REAL CHECK (area > 0),
    parcel_number TEXT,
    plan_number TEXT,
    deed_number TEXT,
    registry_number TEXT,
    notes TEXT,
    state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'sold', 'archived')),
    CHECK ((owner_type = 'company' AND owner_name IS NULL) OR
           (owner_type = 'person' AND owner_name IS NOT NULL AND length(trim(owner_name)) > 0))
);

CREATE INDEX assets_company ON assets(company_id);
CREATE INDEX assets_state ON assets(state);

CREATE TRIGGER assets_company_on_insert BEFORE INSERT ON assets
WHEN NOT EXISTS (SELECT 1 FROM owners WHERE id = NEW.company_id AND type = 'company')
BEGIN
    SELECT RAISE(ABORT, 'Asset company must be a registered company');
END;

CREATE TRIGGER assets_company_on_update BEFORE UPDATE OF company_id ON assets
WHEN NOT EXISTS (SELECT 1 FROM owners WHERE id = NEW.company_id AND type = 'company')
BEGIN
    SELECT RAISE(ABORT, 'Asset company must be a registered company');
END;

CREATE TABLE asset_documents (
    id TEXT PRIMARY KEY,
    asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE RESTRICT,
    category TEXT NOT NULL,
    name TEXT NOT NULL,
    authority TEXT,
    reference_number TEXT,
    issue_date TEXT,
    expiry_date TEXT,
    notes TEXT,
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
);

CREATE INDEX asset_documents_asset ON asset_documents(asset_id);
CREATE INDEX asset_documents_due ON asset_documents(expiry_date) WHERE archived = 0;

CREATE TABLE asset_attachments (
    document_id TEXT PRIMARY KEY REFERENCES asset_documents(id) ON DELETE RESTRICT,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL CHECK (mime_type IN ('application/pdf', 'image/jpeg', 'image/png')),
    size INTEGER NOT NULL CHECK (size > 0 AND size <= 10485760),
    data BLOB NOT NULL,
    CHECK (length(data) = size)
);

CREATE TABLE asset_events (
    id INTEGER PRIMARY KEY,
    event_type TEXT NOT NULL CHECK (event_type IN ('create', 'update')),
    kind TEXT NOT NULL CHECK (kind IN ('assets', 'asset_documents')),
    record_id TEXT NOT NULL,
    asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE RESTRICT,
    actor TEXT NOT NULL,
    changed_fields TEXT NOT NULL,
    occurred_at TEXT NOT NULL
);

CREATE INDEX asset_events_record ON asset_events(asset_id, id);

UPDATE users SET permissions = json_insert(permissions, '$[#]', 'assets:view')
WHERE EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'users:admin')
  AND NOT EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'assets:view');

UPDATE users SET permissions = json_insert(permissions, '$[#]', 'assets:edit')
WHERE EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'users:admin')
  AND NOT EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'assets:edit');
