"use client";

import { IssueList } from "@/components/issue-list";
import { QUALITY_LABELS } from "@/lib/intel";

export default function DataQualityWorkspace() {
  return (
    <IssueList
      kind="quality"
      title="Data quality"
      description="Missing master data, invalid barcodes, missing units or conversions, invalid prices, transactions without a document reference, incomplete stock snapshots and transaction types the reconciliation does not recognise."
      labels={QUALITY_LABELS}
    />
  );
}
