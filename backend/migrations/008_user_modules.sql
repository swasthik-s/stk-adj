-- 008_user_modules.sql — per-user module access list.
--
-- NULL means "use the role default". A JSON list of module ids gives one user
-- a custom set of screens. The role still controls what the user may change.

alter table stox_users add column if not exists modules text;
