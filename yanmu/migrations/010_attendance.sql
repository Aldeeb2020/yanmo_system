CREATE TABLE attendance_employees (
    company_id TEXT NOT NULL REFERENCES owners(id) ON DELETE RESTRICT,
    person_id TEXT NOT NULL REFERENCES people(id) ON DELETE RESTRICT,
    employee_code TEXT NOT NULL,
    code_key TEXT NOT NULL,
    PRIMARY KEY (company_id, person_id),
    UNIQUE (company_id, code_key)
);

CREATE INDEX attendance_employees_by_person ON attendance_employees(person_id);

CREATE TABLE attendance_terms (
    company_id TEXT NOT NULL,
    person_id TEXT NOT NULL,
    effective_month TEXT NOT NULL,
    salary_cents INTEGER CHECK (salary_cents >= 0),
    payroll_days INTEGER CHECK (payroll_days BETWEEN 1 AND 31),
    scheduled_in TEXT,
    scheduled_out TEXT,
    workdays TEXT NOT NULL CHECK (json_valid(workdays)),
    PRIMARY KEY (company_id, person_id, effective_month),
    FOREIGN KEY (company_id, person_id) REFERENCES attendance_employees(company_id, person_id) ON DELETE CASCADE
);

CREATE TABLE attendance_days (
    company_id TEXT NOT NULL,
    person_id TEXT NOT NULL,
    date TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('unrecorded', 'work', 'paid_leave', 'unpaid_leave', 'absent', 'off')),
    scheduled_in TEXT,
    scheduled_out TEXT,
    actual_in TEXT,
    actual_out TEXT,
    manual_deduction_cents INTEGER NOT NULL CHECK (manual_deduction_cents >= 0),
    deduction_override_cents INTEGER CHECK (deduction_override_cents >= 0),
    notes TEXT,
    PRIMARY KEY (company_id, person_id, date),
    FOREIGN KEY (company_id, person_id) REFERENCES attendance_employees(company_id, person_id) ON DELETE CASCADE
);

CREATE INDEX attendance_days_by_month ON attendance_days(company_id, date);

CREATE TABLE attendance_events (
    id INTEGER PRIMARY KEY,
    event_type TEXT NOT NULL CHECK (event_type IN ('create', 'update', 'delete', 'import')),
    company_id TEXT NOT NULL,
    person_id TEXT,
    date TEXT,
    record_id TEXT NOT NULL,
    actor TEXT NOT NULL,
    changed_fields TEXT NOT NULL,
    occurred_at TEXT NOT NULL
);

UPDATE users SET permissions = json_insert(permissions, '$[#]', 'attendance:view')
WHERE EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'users:admin')
  AND NOT EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'attendance:view');

UPDATE users SET permissions = json_insert(permissions, '$[#]', 'attendance:edit')
WHERE EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'users:admin')
  AND NOT EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'attendance:edit');
