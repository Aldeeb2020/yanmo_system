ALTER TABLE owners ADD COLUMN cr_number TEXT;
ALTER TABLE owners ADD COLUMN unified_number TEXT;
ALTER TABLE owners ADD COLUMN activity TEXT;
ALTER TABLE owners ADD COLUMN city TEXT;
ALTER TABLE owners ADD COLUMN address TEXT;
ALTER TABLE owners ADD COLUMN phone TEXT;
ALTER TABLE owners ADD COLUMN email TEXT;

UPDATE owners SET cr_number = doc_number WHERE type = 'company' AND doc_type = 'cr';
UPDATE owners SET unified_number = doc_number WHERE type = 'company' AND doc_type = 'unified';

CREATE UNIQUE INDEX company_cr_unique ON owners(cr_number) WHERE type = 'company';
CREATE UNIQUE INDEX company_unified_unique ON owners(unified_number) WHERE type = 'company';
