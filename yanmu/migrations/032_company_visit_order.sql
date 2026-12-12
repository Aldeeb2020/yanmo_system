CREATE TABLE company_creation_order (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id TEXT NOT NULL UNIQUE REFERENCES owners(id) ON DELETE CASCADE
);

INSERT INTO company_creation_order (company_id)
SELECT id FROM owners WHERE type = 'company' ORDER BY rowid;

CREATE TRIGGER remember_company_creation_order AFTER INSERT ON owners
WHEN NEW.type = 'company'
BEGIN
    INSERT INTO company_creation_order (company_id) VALUES (NEW.id);
END;

CREATE TABLE company_visits (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    company_id TEXT NOT NULL REFERENCES owners(id) ON DELETE CASCADE,
    UNIQUE (user_id, company_id)
);

CREATE INDEX company_visits_by_company ON company_visits(company_id);
