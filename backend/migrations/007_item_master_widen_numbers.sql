-- 007_item_master_widen_numbers.sql — room for large percentages.
--
-- Margin% and Markup% grow without limit when Cost or Selling is tiny
-- (for example Cost 0.0001 gives Markup% near 100,000,000). TaxPer and
-- Excise% can also be large in some sheets. numeric(12,4) stops below 10^8.
-- These four columns become numeric(18,4), the same as every other number
-- column in item_master. No rows are dropped or rewritten.

alter table item_master
  alter column "Margin%" type numeric(18,4),
  alter column "Markup%" type numeric(18,4),
  alter column "TaxPer" type numeric(18,4),
  alter column "Excise%" type numeric(18,4);
