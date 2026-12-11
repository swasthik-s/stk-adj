# STOX ERP — master-data governance

## Current state

Master data lives in the existing tables: `products`, `product_identifiers` (barcodes),
`outlets`, and the branch price and stock
tables added by `001_inventory_intelligence.sql`. The item master screen and the
Supabase store keep working as before.

There is **no** versioned master-data distribution yet. A change to a product is
a direct update in the existing store. The distributed engine copies stock and
document events, not product edits.

## Rules the new work must keep

1. A shared record has one owner: head office, a company, or one outlet.
2. A local change is a new version with a source node and an effective date.
   It is not a silent overwrite of a newer version.
3. A transaction must not reference an item, barcode or outlet that does not
   exist and is not authorized for that node.
4. Shared identifiers stay the same on every node. A temporary local id is
   allowed only if it can be mapped later.
5. Ownership, approval and replication scope are data, not code comments.

## Planned shape (not built)

| Concern | Planned table |
| --- | --- |
| Record ownership and scope | `stox_master_owners` |
| Version history | `stox_master_versions` |
| Distribution and acknowledgement | `stox_master_fanout` |
| Conflicts on shared records | reuse `mesh_events` document id and version |

The mesh engine already reports two versions of one document and never merges
them, so the conflict path can be reused once product edits are written as
events. Until then, this file must not be read as a description of working code.
