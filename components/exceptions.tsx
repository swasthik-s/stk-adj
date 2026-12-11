"use client";

import { IssueList } from "@/components/issue-list";
import { EXCEPTION_LABELS } from "@/lib/intel";

export default function ExceptionsWorkspace() {
  return (
    <IssueList
      kind="exception"
      title="Exception detection"
      description="Negative stock, missing or duplicate transactions, items that are not in the master, wrong unit conversions, unexplained variances, sales below cost and branch disagreements. Every row names the source table it came from."
      labels={EXCEPTION_LABELS}
    />
  );
}
