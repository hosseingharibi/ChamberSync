import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ChamberSync — OpenChamber configuration companion",
  description: "Capture, review, and restore portable OpenChamber configuration on this device.",
  icons: { icon: "/favicon.svg" },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
