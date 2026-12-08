import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = { title: "STK-ADJ | Inventory Operations", description: "Inventory analysis, stock adjustment preparation and document conversion." };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}