CREATE TABLE people (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL CHECK (type IN ('saudi', 'expat')),
    name TEXT NOT NULL,
    birth_date TEXT NOT NULL,
    address TEXT NOT NULL,
    doc_number TEXT NOT NULL,
    residency_expiry TEXT,
    bank_account TEXT NOT NULL,
    iban TEXT NOT NULL,
    mobile TEXT NOT NULL,
    email TEXT NOT NULL,
    CHECK (type = 'expat' OR residency_expiry IS NULL),
    UNIQUE (type, doc_number)
);

CREATE TABLE owners (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL CHECK (type IN ('individual', 'company')),
    name TEXT,
    doc_type TEXT,
    doc_number TEXT,
    person_id TEXT UNIQUE REFERENCES people(id) ON DELETE RESTRICT,
    CHECK (
        (type = 'individual' AND person_id IS NOT NULL AND name IS NULL AND doc_type IS NULL AND doc_number IS NULL)
        OR
        (person_id IS NULL AND name IS NOT NULL AND doc_type IS NOT NULL AND doc_number IS NOT NULL AND (
            (type = 'individual' AND doc_type IN ('national_id', 'residency')) OR
            (type = 'company' AND doc_type IN ('cr', 'unified'))
        ))
    ),
    UNIQUE (doc_type, doc_number)
);

CREATE TABLE cars (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    plate TEXT NOT NULL COLLATE NOCASE UNIQUE,
    model TEXT NOT NULL,
    serial TEXT NOT NULL,
    vin TEXT NOT NULL,
    owner_id TEXT NOT NULL REFERENCES owners(id) ON DELETE RESTRICT,
    driver_id TEXT REFERENCES people(id) ON DELETE RESTRICT,
    insurance_expiry TEXT,
    inspection_expiry TEXT,
    registration_expiry TEXT
);

CREATE INDEX cars_by_owner ON cars(owner_id);
CREATE INDEX cars_by_driver ON cars(driver_id);
CREATE INDEX cars_by_insurance ON cars(insurance_expiry);
CREATE INDEX cars_by_inspection ON cars(inspection_expiry);
CREATE INDEX cars_by_registration ON cars(registration_expiry);
CREATE INDEX people_by_residency ON people(residency_expiry) WHERE type = 'expat';
