-- Enable archive access at startup, after the server can serve the new routes.
UPDATE users SET permissions = json_insert(permissions, '$[#]', 'archive:view')
WHERE EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'users:admin')
  AND NOT EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'archive:view');

UPDATE users SET permissions = json_insert(permissions, '$[#]', 'archive:edit')
WHERE EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'users:admin')
  AND NOT EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'archive:edit');
