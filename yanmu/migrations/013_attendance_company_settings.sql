CREATE TABLE attendance_company_settings (
    company_id TEXT NOT NULL REFERENCES owners(id) ON DELETE CASCADE,
    effective_month TEXT NOT NULL,
    rest_days TEXT NOT NULL CHECK (json_valid(rest_days)),
    grace_minutes INTEGER NOT NULL CHECK (grace_minutes BETWEEN 0 AND 1439),
    scheduled_in TEXT,
    scheduled_out TEXT,
    payroll_days INTEGER CHECK (payroll_days BETWEEN 1 AND 31),
    PRIMARY KEY (company_id, effective_month)
);

CREATE TABLE attendance_terms_next (
    company_id TEXT NOT NULL,
    person_id TEXT NOT NULL,
    effective_month TEXT NOT NULL,
    salary_cents INTEGER CHECK (salary_cents >= 0),
    payroll_days INTEGER CHECK (payroll_days BETWEEN 1 AND 31),
    scheduled_in TEXT,
    scheduled_out TEXT,
    weekday_modes TEXT NOT NULL CHECK (json_valid(weekday_modes)),
    grace_minutes INTEGER CHECK (grace_minutes BETWEEN 0 AND 1439),
    weekday_schedule TEXT NOT NULL CHECK (json_valid(weekday_schedule)),
    PRIMARY KEY (company_id, person_id, effective_month),
    FOREIGN KEY (company_id, person_id) REFERENCES attendance_employees(company_id, person_id) ON DELETE CASCADE
);

INSERT INTO attendance_terms_next
SELECT t.company_id, t.person_id, t.effective_month, t.salary_cents, t.payroll_days,
    t.scheduled_in, t.scheduled_out,
    (SELECT json_group_object(day.value, CASE WHEN EXISTS (
        SELECT 1 FROM json_each(t.workdays) AS workday WHERE workday.value = day.value
    ) THEN 'work' ELSE 'off' END) FROM json_each('[0,1,2,3,4,5,6]') AS day),
    t.grace_minutes, t.weekday_schedule
FROM attendance_terms AS t;

DROP TABLE attendance_terms;
ALTER TABLE attendance_terms_next RENAME TO attendance_terms;
