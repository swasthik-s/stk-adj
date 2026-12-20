-- 005_item_master.sql — the item master table with one column per header.
--
-- Column names are the exact item master headers (iTrade item master).
-- Each column also carries a comment with its header name, so the header can
-- be read from the database itself.
-- The app item list stays in `items` (JSON). PgStore writes both tables.
-- Additive only: `create table if not exists`.

create table if not exists item_master (
  "Item Barcode" text,
  "Item Name" text not null default '',
  "Item No" text primary key,
  "Unit" text,
  "CF" numeric(18,6) default 1,
  "Stock" numeric(18,4) default 0,
  "Stock Multi" numeric(18,4) default 0,
  "Cost" numeric(18,4),
  "Selling" numeric(18,4),
  "Category" text,
  "Group" text,
  "Brand" text,
  "Margin%" numeric(12,4),
  "Markup%" numeric(12,4),
  "Pack Qty" numeric(18,4) default 1,
  "LP Price" numeric(18,4),
  "Tax" numeric(18,4),
  "TaxPer" numeric(12,4),
  "IsNonStockItem" boolean not null default false,
  "IsMainBundleItem" boolean not null default false,
  "IsBundleItem" boolean not null default false,
  "Packing" text,
  "MRP Tax" numeric(18,4),
  "Net MRP" numeric(18,4),
  "MRP2 Tax" numeric(18,4),
  "Class" text,
  "Supplier Code" text,
  "Supplier" text,
  "Selling2" numeric(18,4),
  "Sales (Inc VAT)" numeric(18,4),
  "MainItemName" text,
  "MainItemBarcode" text,
  "IsPrefixItem" boolean not null default false,
  "IsMainItem" boolean not null default false,
  "Is Batch" boolean not null default false,
  "Excise%" numeric(12,4) default 0,
  "Allow Selling Edit" boolean not null default true,
  "Allow Cost Edit" boolean not null default true,
  "Net MRP2" numeric(18,4),
  "IsHide" boolean not null default false,
  "WAC" numeric(18,4),
  "Is Active" boolean not null default true,
  "Cost Inc.Vat" numeric(18,4),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on column item_master."Item Barcode" is 'Item Barcode';
comment on column item_master."Item Name" is 'Item Name';
comment on column item_master."Item No" is 'Item No';
comment on column item_master."Unit" is 'Unit';
comment on column item_master."CF" is 'CF';
comment on column item_master."Stock" is 'Stock';
comment on column item_master."Stock Multi" is 'Stock Multi';
comment on column item_master."Cost" is 'Cost';
comment on column item_master."Selling" is 'Selling';
comment on column item_master."Category" is 'Category';
comment on column item_master."Group" is 'Group';
comment on column item_master."Brand" is 'Brand';
comment on column item_master."Margin%" is 'Margin%';
comment on column item_master."Markup%" is 'Markup%';
comment on column item_master."Pack Qty" is 'Pack Qty';
comment on column item_master."LP Price" is 'LP Price';
comment on column item_master."Tax" is 'Tax';
comment on column item_master."TaxPer" is 'TaxPer';
comment on column item_master."IsNonStockItem" is 'IsNonStockItem';
comment on column item_master."IsMainBundleItem" is 'IsMainBundleItem';
comment on column item_master."IsBundleItem" is 'IsBundleItem';
comment on column item_master."Packing" is 'Packing';
comment on column item_master."MRP Tax" is 'MRP Tax';
comment on column item_master."Net MRP" is 'Net MRP';
comment on column item_master."MRP2 Tax" is 'MRP2 Tax';
comment on column item_master."Class" is 'Class';
comment on column item_master."Supplier Code" is 'Supplier Code';
comment on column item_master."Supplier" is 'Supplier';
comment on column item_master."Selling2" is 'Selling2';
comment on column item_master."Sales (Inc VAT)" is 'Sales (Inc VAT)';
comment on column item_master."MainItemName" is 'MainItemName';
comment on column item_master."MainItemBarcode" is 'MainItemBarcode';
comment on column item_master."IsPrefixItem" is 'IsPrefixItem';
comment on column item_master."IsMainItem" is 'IsMainItem';
comment on column item_master."Is Batch" is 'Is Batch';
comment on column item_master."Excise%" is 'Excise%';
comment on column item_master."Allow Selling Edit" is 'Allow Selling Edit';
comment on column item_master."Allow Cost Edit" is 'Allow Cost Edit';
comment on column item_master."Net MRP2" is 'Net MRP2';
comment on column item_master."IsHide" is 'IsHide';
comment on column item_master."WAC" is 'WAC';
comment on column item_master."Is Active" is 'Is Active';
comment on column item_master."Cost Inc.Vat" is 'Cost Inc.Vat';

create index if not exists item_master_barcode_idx on item_master ("Item Barcode");
create index if not exists item_master_name_idx on item_master ("Item Name");
create index if not exists item_master_category_idx on item_master ("Category");
create index if not exists item_master_supplier_idx on item_master ("Supplier");
create index if not exists item_master_updated_idx on item_master (updated_at desc);
