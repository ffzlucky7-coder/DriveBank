import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "DriveBank — All your drives. One intelligent workspace.",
  description:
    "DriveBank V3 (Apple Liquid Glass Open Source Edition): multi-account Google Drive workspace, physical & pooled folder routing, zero-staging Turbo transfers, Windows virtual drive, and 30-tool AI agent MCP hub.",
  icons: {
    icon: "/favicon.ico",
  },
  openGraph: {
    title: "DriveBank V3 — Liquid Glass Open Source Edition",
    description: "All your drives. One intelligent workspace.",
    images: ["/og-preview.png"],
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="db-ambient-bg min-h-screen font-sans text-ink antialiased dark:text-slate-100">
        {children}
      </body>
    </html>
  );
}
