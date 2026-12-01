ALTER TABLE record_files ADD COLUMN original_filename TEXT;
ALTER TABLE trash_attachment_versions ADD COLUMN original_filename TEXT;
CREATE INDEX trash_attachment_versions_by_version ON trash_attachment_versions(version_id);
