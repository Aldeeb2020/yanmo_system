CREATE TABLE utility_services (
    id TEXT PRIMARY KEY,
    asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE RESTRICT,
    service TEXT NOT NULL CHECK (service IN ('water', 'electricity', 'internet')),
    meter_number TEXT NOT NULL COLLATE NOCASE,
    provider TEXT,
    notes TEXT,
    archived_at TEXT,
    created_at TEXT NOT NULL,
    created_by TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_by TEXT NOT NULL,
    UNIQUE (service, meter_number)
);

CREATE INDEX utility_services_asset ON utility_services(asset_id);

CREATE TABLE utility_accounts (
    id TEXT PRIMARY KEY,
    service_id TEXT NOT NULL REFERENCES utility_services(id) ON DELETE RESTRICT,
    account_number TEXT NOT NULL COLLATE NOCASE,
    effective_from TEXT NOT NULL,
    notes TEXT,
    recorded_at TEXT NOT NULL,
    recorded_by TEXT NOT NULL,
    UNIQUE (service_id, effective_from)
);

CREATE VIEW utility_account_periods AS
SELECT h.*, date(lead(effective_from) OVER (PARTITION BY service_id ORDER BY effective_from), '-1 day') AS effective_to
FROM utility_accounts h;

CREATE TABLE utility_bills (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES utility_accounts(id) ON DELETE RESTRICT,
    account_number TEXT NOT NULL,
    month TEXT NOT NULL,
    amount_halalas INTEGER NOT NULL CHECK (typeof(amount_halalas) = 'integer' AND amount_halalas BETWEEN 0 AND 9999999999),
    due_date TEXT,
    paid_at TEXT,
    notes TEXT,
    created_at TEXT NOT NULL,
    created_by TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_by TEXT NOT NULL,
    UNIQUE (account_id, month)
);

CREATE INDEX utility_bills_month ON utility_bills(month);

CREATE VIEW utility_overview AS
SELECT u.*, a.name AS asset_name, a.company_id, c.name AS company_name,
    (u.archived_at IS NOT NULL) AS archived,
    current.id AS current_account_id, current.account_number AS current_account_number,
    current.effective_from AS current_account_start
FROM utility_services u
JOIN assets a ON a.id = u.asset_id
JOIN owners c ON c.id = a.company_id
LEFT JOIN utility_accounts current ON current.id = (
    SELECT h.id FROM utility_accounts h WHERE h.service_id = u.id
      AND h.effective_from <= date('now', '+3 hours')
    ORDER BY h.effective_from DESC LIMIT 1
);

UPDATE users SET permissions = json_insert(permissions, '$[#]', 'utilities:view')
WHERE EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'users:admin')
  AND NOT EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'utilities:view');

UPDATE users SET permissions = json_insert(permissions, '$[#]', 'utilities:edit')
WHERE EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'users:admin')
  AND NOT EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'utilities:edit');
