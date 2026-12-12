CREATE TABLE rental_imports (
    id TEXT PRIMARY KEY,
    filename TEXT NOT NULL,
    fingerprint TEXT NOT NULL UNIQUE,
    recorded_at TEXT NOT NULL
);

CREATE TABLE rental_import_rows (
    id TEXT PRIMARY KEY,
    import_id TEXT NOT NULL REFERENCES rental_imports(id) ON DELETE RESTRICT,
    sheet TEXT NOT NULL,
    row_number INTEGER NOT NULL CHECK (typeof(row_number) = 'integer' AND row_number > 0),
    property_name TEXT,
    unit_number TEXT,
    data TEXT NOT NULL CHECK (json_valid(data) AND json_type(data) = 'object'),
    review TEXT NOT NULL CHECK (json_valid(review) AND json_type(review) = 'array'),
    unit_id TEXT REFERENCES rental_units(id) ON DELETE RESTRICT,
    contract_id TEXT REFERENCES rental_contracts(id) ON DELETE RESTRICT,
    period_id TEXT REFERENCES rental_periods(id) ON DELETE RESTRICT,
    UNIQUE (import_id, sheet, row_number)
);

CREATE INDEX rental_import_rows_property ON rental_import_rows(property_name);

CREATE TABLE rental_imported_periods (
    period_id TEXT PRIMARY KEY REFERENCES rental_periods(id) ON DELETE RESTRICT,
    row_id TEXT NOT NULL UNIQUE REFERENCES rental_import_rows(id) ON DELETE RESTRICT,
    rent_paid_halalas INTEGER NOT NULL CHECK (typeof(rent_paid_halalas) = 'integer' AND rent_paid_halalas BETWEEN 0 AND 9999999999),
    tax_paid_halalas INTEGER NOT NULL CHECK (typeof(tax_paid_halalas) = 'integer' AND tax_paid_halalas BETWEEN 0 AND 9999999999),
    inferred_due INTEGER NOT NULL DEFAULT 1 CHECK (inferred_due IN (0, 1))
);

DROP VIEW rental_period_balances;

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
    SELECT totals.*,
        rent_due_halalas - rent_paid_halalas AS rent_remaining_halalas,
        tax_due_halalas - tax_paid_halalas AS tax_remaining_halalas
    FROM (
        SELECT p.*,
            coalesce(observed.rent_paid_halalas, 0) AS imported_rent_paid_halalas,
            coalesce(observed.tax_paid_halalas, 0) AS imported_tax_paid_halalas,
            coalesce(observed.inferred_due, 0) AS inferred_due,
            coalesce(paid.rent, 0) + coalesce(observed.rent_paid_halalas, 0) AS rent_paid_halalas,
            coalesce(paid.tax, 0) + coalesce(observed.tax_paid_halalas, 0) AS tax_paid_halalas
        FROM rental_periods p
        LEFT JOIN rental_imported_periods observed ON observed.period_id = p.id
        LEFT JOIN (
            SELECT period_id, sum(rent_paid_halalas) AS rent, sum(tax_paid_halalas) AS tax
            FROM rental_payments GROUP BY period_id
        ) paid ON paid.period_id = p.id
    ) totals
) balance;
