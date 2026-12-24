-- Remove the retired order capability while preserving every other permission.
UPDATE users
SET perms = (SELECT json_group_array(value) FROM json_each(users.perms) WHERE value <> 'orders')
WHERE json_valid(perms) AND EXISTS (SELECT 1 FROM json_each(users.perms) WHERE value = 'orders');
DROP TABLE IF EXISTS orders;
