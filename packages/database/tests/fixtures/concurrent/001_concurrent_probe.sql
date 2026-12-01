CREATE TABLE concurrent_migration_probe (id integer PRIMARY KEY);
SELECT pg_sleep(0.3);
INSERT INTO concurrent_migration_probe (id) VALUES (1);
