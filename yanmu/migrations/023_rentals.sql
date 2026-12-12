CREATE TABLE rental_properties (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    notes TEXT,
    recorded_at TEXT NOT NULL,
    recorded_by TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_by TEXT NOT NULL
);

CREATE TABLE rental_units (
    id TEXT PRIMARY KEY,
    property_id TEXT NOT NULL REFERENCES rental_properties(id) ON DELETE RESTRICT,
    number TEXT NOT NULL COLLATE NOCASE,
    type TEXT NOT NULL,
    value_halalas INTEGER CHECK (value_halalas IS NULL OR
        (typeof(value_halalas) = 'integer' AND value_halalas BETWEEN 0 AND 9999999999)),
    notes TEXT,
    recorded_at TEXT NOT NULL,
    recorded_by TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_by TEXT NOT NULL,
    UNIQUE (property_id, number)
);

CREATE TABLE rental_contracts (
    id TEXT PRIMARY KEY,
    unit_id TEXT NOT NULL REFERENCES rental_units(id) ON DELETE RESTRICT,
    number TEXT,
    tenant_name TEXT NOT NULL,
    tenant_phone TEXT,
    starts_on TEXT NOT NULL,
    ends_on TEXT NOT NULL CHECK (ends_on >= starts_on),
    annual_rent_halalas INTEGER NOT NULL CHECK (typeof(annual_rent_halalas) = 'integer' AND annual_rent_halalas BETWEEN 0 AND 9999999999),
    notes TEXT,
    recorded_at TEXT NOT NULL,
    recorded_by TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_by TEXT NOT NULL
);

CREATE INDEX rental_contracts_unit_dates ON rental_contracts(unit_id, starts_on, ends_on);

CREATE TABLE rental_periods (
    id TEXT PRIMARY KEY,
    contract_id TEXT NOT NULL REFERENCES rental_contracts(id) ON DELETE RESTRICT,
    starts_on TEXT NOT NULL,
    ends_on TEXT NOT NULL CHECK (ends_on >= starts_on),
    due_on TEXT NOT NULL,
    rent_due_halalas INTEGER NOT NULL CHECK (typeof(rent_due_halalas) = 'integer' AND rent_due_halalas BETWEEN 0 AND 9999999999),
    tax_due_halalas INTEGER NOT NULL CHECK (typeof(tax_due_halalas) = 'integer' AND tax_due_halalas BETWEEN 0 AND 9999999999),
    notes TEXT,
    recorded_at TEXT NOT NULL,
    recorded_by TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_by TEXT NOT NULL
);

CREATE INDEX rental_periods_contract_dates ON rental_periods(contract_id, starts_on, ends_on);
CREATE INDEX rental_periods_due ON rental_periods(due_on);

CREATE TABLE rental_payments (
    id TEXT PRIMARY KEY,
    period_id TEXT NOT NULL REFERENCES rental_periods(id) ON DELETE RESTRICT,
    request_id TEXT CHECK (request_id IS NULL OR length(request_id) BETWEEN 1 AND 80),
    paid_on TEXT NOT NULL,
    rent_paid_halalas INTEGER NOT NULL CHECK (typeof(rent_paid_halalas) = 'integer' AND rent_paid_halalas BETWEEN 0 AND 9999999999),
    tax_paid_halalas INTEGER NOT NULL CHECK (typeof(tax_paid_halalas) = 'integer' AND tax_paid_halalas BETWEEN 0 AND 9999999999),
    reference TEXT,
    notes TEXT,
    recorded_at TEXT NOT NULL,
    recorded_by TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_by TEXT NOT NULL,
    CHECK (rent_paid_halalas + tax_paid_halalas > 0),
    UNIQUE (period_id, request_id)
);

CREATE INDEX rental_payments_period ON rental_payments(period_id, paid_on, id);

CREATE TABLE rental_payment_events (
    id INTEGER PRIMARY KEY,
    payment_id TEXT NOT NULL REFERENCES rental_payments(id) ON DELETE RESTRICT,
    event TEXT NOT NULL CHECK (event IN ('created', 'corrected')),
    actor TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    details TEXT NOT NULL CHECK (json_valid(details))
);

CREATE INDEX rental_payment_events_payment ON rental_payment_events(payment_id, id);

CREATE VIEW rental_period_balances AS
SELECT balance.*,
    rent_due_halalas + tax_due_halalas AS total_due_halalas,
    rent_paid_halalas + tax_paid_halalas AS total_paid_halalas,
    rent_remaining_halalas + tax_remaining_halalas AS total_remaining_halalas,
    CASE
        WHEN rent_remaining_halalas + tax_remaining_halalas = 0 THEN 'paid'
        WHEN rent_paid_halalas + tax_paid_halalas = 0 THEN 'unpaid'
        ELSE 'partial'
    END AS status
FROM (
    SELECT p.*,
        coalesce(paid.rent, 0) AS rent_paid_halalas,
        coalesce(paid.tax, 0) AS tax_paid_halalas,
        p.rent_due_halalas - coalesce(paid.rent, 0) AS rent_remaining_halalas,
        p.tax_due_halalas - coalesce(paid.tax, 0) AS tax_remaining_halalas
    FROM rental_periods p LEFT JOIN (
        SELECT period_id, sum(rent_paid_halalas) AS rent, sum(tax_paid_halalas) AS tax
        FROM rental_payments GROUP BY period_id
    ) paid ON paid.period_id = p.id
) balance;

UPDATE users SET permissions = json_insert(permissions, '$[#]', 'rentals:view')
WHERE EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'users:admin')
  AND NOT EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'rentals:view');

UPDATE users SET permissions = json_insert(permissions, '$[#]', 'rentals:edit')
WHERE EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'users:admin')
  AND NOT EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'rentals:edit');
