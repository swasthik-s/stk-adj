-- 010_stox_users_legacy_schema.sql — make an older stox_users table match the
-- ERP schema.
--
-- Some Supabase projects already have stox_users and stox_sessions tables from
-- an older app. That stox_users table has a uuid id, a boolean active flag and
-- no display_name, password_salt or last_login. Because 003_erp.sql uses
-- "create table if not exists", it skipped the existing table. Setup and sign-in
-- then failed on the missing columns and the uuid type.
--
-- Every row is kept. On a database built from 003_erp.sql these statements do
-- nothing. Each one is safe to run again.

alter table stox_users add column if not exists display_name text not null default '';
alter table stox_users add column if not exists password_salt text not null default '';
alter table stox_users add column if not exists last_login text;
update stox_users set display_name = username where coalesce(display_name, '') = '';

do $$
declare
  fk record;
begin
  -- users.id and sessions.user_id change from uuid to text together, so the
  -- foreign key between them is dropped and added again.
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'stox_users'
      and column_name = 'id' and data_type = 'uuid'
  ) or exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'stox_sessions'
      and column_name = 'user_id' and data_type = 'uuid'
  ) then
    for fk in
      select conname from pg_constraint
      where contype = 'f' and conrelid = 'stox_sessions'::regclass
        and confrelid = 'stox_users'::regclass
    loop
      execute format('alter table stox_sessions drop constraint %I', fk.conname);
    end loop;
    if exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'stox_users'
        and column_name = 'id' and data_type = 'uuid'
    ) then
      alter table stox_users alter column id drop default;
      alter table stox_users alter column id type text using id::text;
      alter table stox_users alter column id set default gen_random_uuid()::text;
    end if;
    if exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'stox_sessions'
        and column_name = 'user_id' and data_type = 'uuid'
    ) then
      alter table stox_sessions alter column user_id type text using user_id::text;
    end if;
    alter table stox_sessions add constraint stox_sessions_user_id_fkey
      foreign key (user_id) references stox_users (id) on delete cascade;
  end if;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'stox_users'
      and column_name = 'active' and data_type = 'boolean'
  ) then
    alter table stox_users alter column active drop default;
    alter table stox_users alter column active type integer
      using case when active then 1 else 0 end;
    alter table stox_users alter column active set default 1;
  end if;
end $$;
