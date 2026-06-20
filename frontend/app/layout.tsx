import type { Metadata } from "next";
import "./globals.css";
import { TaxonomyProvider } from "@/lib/taxonomy";

export const metadata: Metadata = {
  title: "PhotoRef Finder",
  description: "Find photography references by mood, light and composition.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body><TaxonomyProvider>{children}</TaxonomyProvider></body>
    </html>
  );
}
