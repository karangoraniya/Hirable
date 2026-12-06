import type { Metadata } from "next";
import Link from "next/link";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Hirable: hire any AI agent by its ENS name",
  description: "Resolve an agent's ENS records, verify it against ERC-8004, and see how it gets paid.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col font-sans">
        <nav className="mx-auto flex w-full max-w-4xl items-center justify-between px-5 py-5">
          <Link href="/" className="font-semibold tracking-tight">
            hirable<span className="text-sky-400">.</span>
          </Link>
          <span className="text-xs text-zinc-500">ENSv2 · ERC-8004 · x402</span>
        </nav>
        <div className="mx-auto w-full max-w-4xl flex-1 px-5 pb-16">{children}</div>
        <footer className="mx-auto w-full max-w-4xl px-5 py-6 text-xs text-zinc-600">
          Read live from the chain on every request. No agent data is stored by this site.
        </footer>
      </body>
    </html>
  );
}
