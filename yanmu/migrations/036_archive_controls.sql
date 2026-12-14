-- Preserve existing capabilities while allowing new accounts to be more restricted.
UPDATE users SET permissions=json_insert(permissions,'$[#]','archive:export')
WHERE EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value='archive:view')
  AND NOT EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value='archive:export');

UPDATE users SET permissions=json_insert(permissions,'$[#]','archive:delete')
WHERE EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value='archive:edit')
  AND EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value='archive:view')
  AND NOT EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value='archive:delete');
