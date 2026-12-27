-- Retire recruitment while retaining every other administrator permission.
CREATE TEMP TABLE migration_008_permissions_guard (ok INTEGER NOT NULL CHECK (ok = 1));
INSERT INTO migration_008_permissions_guard
SELECT CASE WHEN EXISTS (SELECT 1 FROM users WHERE NOT json_valid(perms) OR json_type(perms) <> 'array') THEN 0 ELSE 1 END;
DROP TABLE migration_008_permissions_guard;
UPDATE users
SET perms = (SELECT json_group_array(value) FROM json_each(users.perms) WHERE value <> 'applications')
WHERE EXISTS (SELECT 1 FROM json_each(users.perms) WHERE value = 'applications');
DROP TABLE applications;
