-- 009_user_email.sql — email column on stox_users.
--
-- The cloud table already has a NOT NULL email column with no default.
-- Adding it here with a default of '' lets a user row sync without an email.
-- On a database that already has the column, only the default is set.

alter table stox_users add column if not exists email text not null default '';
alter table stox_users alter column email set default '';
