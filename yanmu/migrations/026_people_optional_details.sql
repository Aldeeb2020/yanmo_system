CREATE TABLE people_next (
    id TEXT PRIMARY KEY,
    type TEXT CHECK (type IN ('saudi', 'expat')),
    name TEXT NOT NULL,
    birth_date TEXT NOT NULL,
    address TEXT NOT NULL,
    doc_number TEXT,
    residency_expiry TEXT,
    bank_account TEXT NOT NULL,
    iban TEXT NOT NULL,
    mobile TEXT NOT NULL,
    email TEXT NOT NULL,
    CHECK (type = 'expat' OR residency_expiry IS NULL),
    UNIQUE (type, doc_number)
);

INSERT INTO people_next (id, type, name, birth_date, address, doc_number, residency_expiry, bank_account, iban, mobile, email)
SELECT id, type, name, birth_date, address, doc_number, residency_expiry, bank_account, iban, mobile, email FROM people;

DROP TABLE people;
ALTER TABLE people_next RENAME TO people;

CREATE INDEX people_by_residency ON people(residency_expiry) WHERE type = 'expat';
CREATE UNIQUE INDEX people_by_unclassified_document ON people(doc_number) WHERE type IS NULL AND doc_number IS NOT NULL;

CREATE TRIGGER people_keep_record_documents BEFORE DELETE ON people
WHEN EXISTS (SELECT 1 FROM record_documents WHERE kind = 'people' AND record_id = OLD.id)
BEGIN
    SELECT RAISE(ABORT, 'Person has retained documents');
END;
