import type { Metadata } from "next";

import Workspace from "@/components/workspace";

export const metadata: Metadata = {
  title: "STK-ADJ — Workspace",
};

export default function AppPage() {
  return <Workspace />;
}
