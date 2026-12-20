-- 006_item_master_barcode_pk.sql — one row per barcode.
--
-- One item can have many barcodes under one Item No (multi-barcode item), so
-- "Item No" cannot be the primary key. The barcode is the primary key.
-- Safe to run again: the block only adds the key when it is missing.

update item_master set "Item Barcode" = 'NOBAR-' || "Item No"
where coalesce("Item Barcode", '') = '';

delete from item_master a using item_master b
where a."Item Barcode" = b."Item Barcode" and a.ctid < b.ctid;

do $$
declare
  pk_name text;
  pk_cols text;
begin
  select c.conname,
         (select string_agg(a.attname, ',' order by u.ord)
          from unnest(c.conkey) with ordinality u(attnum, ord)
          join pg_attribute a on a.attrelid = c.conrelid and a.attnum = u.attnum)
    into pk_name, pk_cols
  from pg_constraint c
  where c.conrelid = 'item_master'::regclass and c.contype = 'p';
  if pk_cols is distinct from 'Item Barcode' then
    if pk_name is not null then
      execute format('alter table item_master drop constraint %I', pk_name);
    end if;
    alter table item_master alter column "Item Barcode" set not null;
    alter table item_master add constraint item_master_pkey primary key ("Item Barcode");
  end if;
end $$;

create index if not exists item_master_itemno_idx on item_master ("Item No");
