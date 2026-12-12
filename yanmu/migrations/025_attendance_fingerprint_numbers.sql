ALTER TABLE attendance_employees ADD COLUMN fingerprint_code TEXT;
ALTER TABLE attendance_employees ADD COLUMN fingerprint_key TEXT
    CHECK ((fingerprint_code IS NULL) = (fingerprint_key IS NULL));

CREATE UNIQUE INDEX attendance_fingerprint_key_per_company
    ON attendance_employees(company_id, fingerprint_key) WHERE fingerprint_key IS NOT NULL;
