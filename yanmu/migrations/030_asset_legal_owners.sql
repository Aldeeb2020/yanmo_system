DROP VIEW utility_overview;

CREATE TABLE assets_next (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    owner_type TEXT NOT NULL CHECK (owner_type IN ('company', 'person')),
    owner_name TEXT NOT NULL CHECK (length(trim(owner_name)) > 0),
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
    owner_company_id TEXT REFERENCES owners(id) ON DELETE RESTRICT,
    owner_person_id TEXT REFERENCES people(id) ON DELETE RESTRICT,
    CHECK ((owner_type = 'company' AND owner_company_id IS NOT NULL AND owner_person_id IS NULL) OR
           (owner_type = 'person' AND owner_company_id IS NULL))
);

INSERT INTO assets_next (id, name, owner_type, owner_name, property_type, use, city, district,
    address, area, parcel_number, plan_number, deed_number, registry_number, notes, state, owner_company_id, owner_person_id)
SELECT a.id, a.name, a.owner_type,
    CASE WHEN a.owner_type = 'company' AND a.owner_company_id IS NULL THEN c.name ELSE a.owner_name END,
    a.property_type, a.use, a.city, a.district, a.address, a.area, a.parcel_number, a.plan_number, a.deed_number,
    a.registry_number, a.notes, a.state,
    CASE WHEN a.owner_type = 'company' THEN coalesce(a.owner_company_id, a.company_id) END, a.owner_person_id
FROM assets a LEFT JOIN owners c ON c.id = a.company_id;

DROP TABLE assets;
ALTER TABLE assets_next RENAME TO assets;

CREATE INDEX assets_state ON assets(state);
CREATE INDEX assets_owner_company ON assets(owner_company_id) WHERE owner_company_id IS NOT NULL;
CREATE INDEX assets_owner_person ON assets(owner_person_id) WHERE owner_person_id IS NOT NULL;

CREATE TRIGGER assets_company_on_insert BEFORE INSERT ON assets
WHEN NEW.owner_company_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM owners WHERE id = NEW.owner_company_id AND type = 'company')
BEGIN
    SELECT RAISE(ABORT, 'Asset owner must be a registered company');
END;

CREATE TRIGGER assets_company_on_update BEFORE UPDATE OF owner_company_id ON assets
WHEN NEW.owner_company_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM owners WHERE id = NEW.owner_company_id AND type = 'company')
BEGIN
    SELECT RAISE(ABORT, 'Asset owner must be a registered company');
END;

CREATE VIEW utility_overview AS
SELECT u.*, a.name AS asset_name, a.owner_company_id AS company_id, oc.name AS company_name,
    a.owner_type, a.owner_company_id, a.owner_person_id,
    coalesce(oc.name, op.name, a.owner_name) AS owner_name,
    (u.archived_at IS NOT NULL) AS archived,
    current.id AS current_account_id, current.account_number AS current_account_number,
    current.effective_from AS current_account_start
FROM utility_services u
JOIN assets a ON a.id = u.asset_id
LEFT JOIN owners oc ON oc.id = a.owner_company_id
LEFT JOIN people op ON op.id = a.owner_person_id
LEFT JOIN utility_accounts current ON current.id = (
    SELECT h.id FROM utility_accounts h WHERE h.service_id = u.id
      AND h.effective_from <= date('now', '+3 hours')
    ORDER BY h.effective_from DESC LIMIT 1
);
