ALTER TABLE people ADD COLUMN national_id_expiry TEXT
    CHECK (national_id_expiry IS NULL OR type IS 'saudi');

CREATE INDEX people_by_national_id_expiry ON people(national_id_expiry) WHERE type = 'saudi';
