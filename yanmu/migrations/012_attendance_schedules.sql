ALTER TABLE attendance_terms ADD COLUMN grace_minutes INTEGER NOT NULL DEFAULT 0 CHECK (grace_minutes BETWEEN 0 AND 1439);
ALTER TABLE attendance_terms ADD COLUMN weekday_schedule TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(weekday_schedule));
