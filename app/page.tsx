import type { Metadata } from "next";

import SiteHome from "@/components/site-home";

export const metadata: Metadata = {
  title: "STK-ADJ — Stock adjustment, auditing and label printing",
  description:
    "STK-ADJ turns supplier documents, masterlists and floor counts into clean, checked stock changes and prints the barcode labels your shelves need.",
};

export default function Home() {
  return <SiteHome />;
}
