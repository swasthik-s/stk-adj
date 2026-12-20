import type { Metadata } from "next";

import AppGate from "@/components/app-gate";

export const metadata: Metadata = {
  title: "STK-ADJ — Workspace",
};

export default function AppPage() {
  return <AppGate />;
}
